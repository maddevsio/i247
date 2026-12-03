import type { DatabaseSync } from 'node:sqlite';
import { factWasRetired, retireExpiredHostFacts } from './management-fact-retention.js';
import { readWorkflowPolicy } from '../config/state/workflow-policy.js';
import { z } from 'zod';
import { commitShaSchema } from '../model/commit-sha.js';
import type { FactoryConfig } from '../config/config.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { assignmentRun, managementKey, managementStopped, readManagement, recordedManagementRun, updateManagement } from './management-state.js';

export const managementFactInput = z.object({
  audience: z.string().regex(/^[a-z][a-z0-9_-]*$/),
  id: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/),
});

export const hostObservation = z.object({
  source: z.literal('host-load'),
  observedAt: z.iso.datetime(),
  load5: z.number().nullable(),
  reason: z.string().nullable(),
});

const policyObservation = z.object({
  source: z.literal('configuration'),
  observedAt: z.iso.datetime(),
  revision: z.int().positive(),
});
const reportObservation = policyObservation.omit({ revision: true }).extend({
  source: z.literal('management-report'), issue: z.int().positive(), report: z.string().trim().min(1),
});
const deliveryObservation = reportObservation.omit({ report: true }).extend({
  source: z.literal('delivery-ready'), requirements: z.string(), repository: z.string(), pr: z.int().positive(), head: commitShaSchema,
});
const ownerQuestion = reportObservation.extend({
  source: z.literal('owner-question'), status: z.enum(['unknown', 'disabled', 'sent']),
});
const ordinaryObservation = z.discriminatedUnion('source', [hostObservation, policyObservation, reportObservation, deliveryObservation]);
const roleObservation = z.union([ordinaryObservation, ownerQuestion]);

export type ManagementAudience = z.infer<typeof managementFactInput>['audience'];
type FactInput = z.infer<typeof managementFactInput>;
type RoleObservation = z.infer<typeof roleObservation>;

export function roleChannel(run: string, audience: ManagementAudience) {
  return `i247-${run}-${audience}`;
}

function requireRun(recorded: string, run: string) {
  if (recorded !== run) throw new VerbRefusal('Management observation does not belong to the confirmed run.');
}

export function recordRoleFact(config: FactoryConfig, key: string, run: string, fact: FactInput, read: () => RoleObservation) {
  return updateManagement(config, key, database => {
    requireRun(assignmentRun(database, key), run);
    return writeRoleFact(database, run, fact, read);
  });
}

export function writeRoleFact(database: DatabaseSync, run: string, fact: FactInput, read: () => RoleObservation) {
  const previous = storedRoleFact(database, run, fact);
  if (previous) return previous;
  if (factWasRetired(database, run, fact)) throw new VerbRefusal('This acknowledged observation has expired. Its ID is retained.');
  const observation = roleObservation.parse(read());
  database.prepare('INSERT INTO management_fact (run, audience, id, observation) VALUES (?, ?, ?, ?)')
    .run(run, fact.audience, fact.id, JSON.stringify(observation));
  return observation;
}

function storedRoleFact(database: DatabaseSync, run: string, fact: FactInput) {
  const row = database.prepare('SELECT observation FROM management_fact WHERE run = ? AND audience = ? AND id = ?')
    .get(run, fact.audience, fact.id);
  return row ? roleObservation.parse(JSON.parse(String(row.observation))) : null;
}

export function readStoredRoleFact(config: FactoryConfig, path: string, run: string, fact: FactInput) {
  return readManagement(config, path, database => {
    requireRun(recordedManagementRun(database, managementKey(path)), run);
    return storedRoleFact(database, run, fact) ?? (factWasRetired(database, run, fact) ? 'retired' as const : null);
  });
}

type FactSelection = 'all' | 'ordinary' | 'blockers';

export function nextRoleFact(config: FactoryConfig, key: string, run: string, audience: ManagementAudience, selection: FactSelection) {
  return updateManagement(config, key, database => {
    if (managementStopped(database)) return { stopped: true, fact: null, revision: null };
    requireRun(assignmentRun(database, key), run);
    const row = database.prepare(`SELECT id, observation FROM management_fact
      WHERE run = ? AND audience = ? AND acknowledged = 0
        AND json_extract(observation, '$.source') <> 'owner-question'
        AND (? = 'all' OR (id GLOB 'task-*-outcome' AND json_extract(observation, '$.source') = 'management-report') = (? = 'blockers'))
      ORDER BY rowid LIMIT 1`).get(run, audience, selection, selection);
    const fact = row ? { id: String(row.id), observation: ordinaryObservation.parse(JSON.parse(String(row.observation))) } : null;
    return { stopped: false, fact, revision: readWorkflowPolicy(database)?.revision ?? null };
  });
}

export function pendingOwnerQuestions(config: FactoryConfig, path: string, run: string, audience: string) {
  return readManagement(config, path, database => database.prepare(`SELECT id, observation FROM management_fact
    WHERE run = ? AND audience = ? AND acknowledged = 0
      AND json_extract(observation, '$.source') = 'owner-question'
    ORDER BY rowid`).all(run, audience).map(row => ({
      id: String(row.id), ...ownerQuestion.parse(JSON.parse(String(row.observation))),
    }))) ?? [];
}

export function recordOwnerQuestionStatus(config: FactoryConfig, key: string, run: string, fact: FactInput, status: z.infer<typeof ownerQuestion>['status']) {
  return updateManagement(config, key, database => {
    database.prepare(`UPDATE management_fact
      SET observation = json_set(observation, '$.status', ?), acknowledged = ?
      WHERE run = ? AND audience = ? AND id = ? AND acknowledged = 0`)
      .run(status, Number(status === 'sent'), run, fact.audience, fact.id);
  });
}

export function confirmRoleFact(config: FactoryConfig, key: string, run: string, fact: FactInput, mode: 'signal' | 'acknowledge' | 'acknowledge-running' = 'signal') {
  return updateManagement(config, key, database => {
    const acknowledge = mode !== 'signal';
    const recorded = mode === 'acknowledge' ? recordedManagementRun(database, key) : assignmentRun(database, key);
    requireRun(recorded, run);
    const identity = [run, fact.audience, fact.id] as const;
    if (!database.prepare('SELECT 1 FROM management_fact WHERE run = ? AND audience = ? AND id = ?').get(...identity)) {
      if (factWasRetired(database, run, fact)) return acknowledge;
      throw new VerbRefusal('Record the management observation before signalling its role.');
    }
    if (acknowledge) {
      const now = Date.now();
      database.prepare(`UPDATE management_fact SET acknowledged = 1,
        acknowledged_at = CASE WHEN acknowledged = 0 THEN ? ELSE acknowledged_at END
        WHERE run = ? AND audience = ? AND id = ?`).run(now, ...identity);
      const retention = config.state.factRetention;
      if (retention && !managementStopped(database)) retireExpiredHostFacts(database, run, retention, now);
    }
    return true;
  });
}
