import { z } from 'zod';
import type { FactoryConfig } from '../config/config.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { assignmentRun, managementStopped, recordedManagementRun, updateManagement } from './management-state.js';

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

export type ManagementAudience = z.infer<typeof managementFactInput>['audience'];
type FactInput = z.infer<typeof managementFactInput>;
type HostObservation = z.infer<typeof hostObservation>;

export function roleChannel(run: string, audience: ManagementAudience) {
  return `i247-${run}-${audience}`;
}

function requireRun(recorded: string, run: string) {
  if (recorded !== run) throw new VerbRefusal('Management observation does not belong to the confirmed run.');
}

export function recordRoleFact(config: FactoryConfig, key: string, run: string, fact: FactInput, read: () => HostObservation) {
  return updateManagement(config, key, database => {
    requireRun(assignmentRun(database, key), run);
    const previous = database.prepare('SELECT observation FROM management_fact WHERE run = ? AND audience = ? AND id = ?')
      .get(run, fact.audience, fact.id);
    if (previous) return hostObservation.parse(JSON.parse(String(previous.observation)));
    const observation = hostObservation.parse(read());
    database.prepare('INSERT INTO management_fact (run, audience, id, observation) VALUES (?, ?, ?, ?)')
      .run(run, fact.audience, fact.id, JSON.stringify(observation));
    return observation;
  });
}

export function nextRoleFact(config: FactoryConfig, key: string, run: string, audience: ManagementAudience) {
  return updateManagement(config, key, database => {
    if (managementStopped(database)) return { stopped: true, fact: null };
    requireRun(assignmentRun(database, key), run);
    const row = database.prepare('SELECT id, observation FROM management_fact WHERE run = ? AND audience = ? AND acknowledged = 0 ORDER BY rowid LIMIT 1')
      .get(run, audience);
    const fact = row ? { id: String(row.id), observation: hostObservation.parse(JSON.parse(String(row.observation))) } : null;
    return { stopped: false, fact };
  });
}

export function acknowledgeRoleFact(config: FactoryConfig, key: string, run: string, fact: FactInput) {
  return updateManagement(config, key, database => {
    requireRun(recordedManagementRun(database, key), run);
    database.prepare('UPDATE management_fact SET acknowledged = 1 WHERE run = ? AND audience = ? AND id = ?')
      .run(run, fact.audience, fact.id);
    return true;
  });
}

export function confirmRoleFact(config: FactoryConfig, key: string, run: string, fact: FactInput) {
  return updateManagement(config, key, database => {
    requireRun(assignmentRun(database, key), run);
    if (!database.prepare('SELECT 1 FROM management_fact WHERE run = ? AND audience = ? AND id = ?').get(run, fact.audience, fact.id)) {
      throw new VerbRefusal('Record the management observation before signalling its role.');
    }
  });
}
