import { z } from 'zod';
import type { FactoryConfig } from '../config/config.js';
import { selectedConfigSource } from '../config/config-source.js';
import { queueStorageRevision } from '../config/state/workflow-migrations.js';
import { githubNumberSchema } from '../model/github-number.js';
import { managementKey, readManagement } from './management-state.js';

const activeRow = z.object({
  run: z.string(), issue: githubNumberSchema, requirements: z.string(),
  threadId: z.string().nullable(), environment: z.string().nullable(),
});

type ActiveAssignment = Omit<z.infer<typeof activeRow>, 'run' | 'issue' | 'requirements'> & { assignment: Pick<z.infer<typeof activeRow>, 'run' | 'issue' | 'requirements'> };

export function observeQueueAssignments(config: FactoryConfig): Map<number, ActiveAssignment> | null | undefined {
  const management = config.t3?.management;
  if (!management || management.params.issue !== undefined) return undefined;
  const path = selectedConfigSource(config, 'invocation');
  if (!path) return null;
  try {
    const key = managementKey(path);
    return readManagement(config, path, database => {
      const rows = database.prepare(`
        SELECT q.run, a.issue, a.requirements, w.thread AS threadId, w.environment
        FROM management_run m
        LEFT JOIN workflow_queue_task q ON q.parent = m.run AND q.finished = 0
        LEFT JOIN workflow_assignment a ON a.run = q.run
        LEFT JOIN workflow_implementer w ON w.run = a.run
        WHERE m.key = ?
        ORDER BY a.issue
      `).all(key);
      if (!rows.length) return null;
      if (rows.length === 1 && rows[0].run === null) return new Map();
      return new Map(activeRow.array().parse(rows).map(({ run, issue, requirements, threadId, environment }) =>
        [issue, { assignment: { run, issue, requirements }, threadId, environment }] as const));
    }, queueStorageRevision);
  } catch {
    return null;
  }
}
