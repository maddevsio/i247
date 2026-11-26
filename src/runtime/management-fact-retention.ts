import type { DatabaseSync } from 'node:sqlite';
import type { FactoryConfig } from '../config/config.js';

type Retention = NonNullable<FactoryConfig['state']['factRetention']>;

export function factWasRetired(database: DatabaseSync, run: string, fact: { audience: string; id: string }) {
  return Boolean(database.prepare('SELECT 1 FROM management_fact_tombstone WHERE run = ? AND audience = ? AND id = ?')
    .get(run, fact.audience, fact.id));
}

const expiredHostFacts = `
  run = ? AND acknowledged = 1 AND acknowledged_at IS NOT NULL AND acknowledged_at < ?
  AND json_extract(observation, '$.source') = 'host-load'
`;

export function retireExpiredHostFacts(database: DatabaseSync, run: string, retention: Retention, now: number) {
  const protectedRun = database.prepare(`
    SELECT EXISTS(SELECT 1 FROM workflow_assignment WHERE run = ?)
      OR EXISTS(SELECT 1 FROM workflow_revision_decision WHERE run = ?)
      OR EXISTS(SELECT 1 FROM workflow_delivery WHERE run = ?) AS protected
  `).get(run, run, run)!.protected;
  if (protectedRun) return;
  const cutoff = now - retention.acknowledgedAgeMs;
  const count = database.prepare(`SELECT count(*) AS count FROM management_fact WHERE ${expiredHostFacts}`).get(run, cutoff)!.count;
  if (Number(count) < retention.cleanupAt) return;
  database.prepare(`
    INSERT INTO management_fact_tombstone (run, audience, id)
    SELECT run, audience, id FROM management_fact WHERE ${expiredHostFacts}
  `).run(run, cutoff);
  database.prepare(`DELETE FROM management_fact WHERE ${expiredHostFacts}`).run(run, cutoff);
}
