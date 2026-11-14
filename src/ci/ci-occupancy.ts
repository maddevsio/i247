import { z } from 'zod';
import type { FactoryConfig } from '../config/config.js';
import { github } from '../pr/pr-observation.js';

const runsSchema = z.object({ total_count: z.number().int().nonnegative(), workflow_runs: z.array(z.object({
  id: z.number(), status: z.string().optional(), created_at: z.string().optional(),
})) });
const jobsSchema = z.object({ total_count: z.number().int().nonnegative(), jobs: z.array(z.unknown()) });

/** Workflow-wide occupancy includes factory-merge runs dispatched from main. */
export function ciOccupancy(config: FactoryConfig, projectId: string, statuses = ['queued', 'in_progress', 'waiting', 'requested', 'pending']) {
  const project = config.projects[projectId];
  const source = project.githubReadiness!.ciSource!;
  const root = `repos/${source.repository}/actions`;
  const active = new Set<number>();
  const ignored = new Map<number, { id: number; age_minutes: number }>();
  const now = Date.now();
  for (const status of statuses) {
    const runs = runsSchema.parse(github(`${root}/workflows/${source.workflow}/runs?status=${status}&per_page=100`));
    if (runs.total_count !== runs.workflow_runs.length) process.stderr.write(`CI occupancy note: count/list mismatch for ${status} (reported ${runs.total_count}, received ${runs.workflow_runs.length}); using received runs\n`);
    for (const run of runs.workflow_runs) {
      const age = (now - Date.parse(run.created_at ?? '')) / 60000;
      if (status === 'queued' && run.status === 'queued' && age > project.ci.staleQueuedMinutes) {
        const jobs = jobsSchema.parse(github(`${root}/runs/${run.id}/jobs?per_page=1`));
        if (jobs.total_count === 0 && jobs.jobs.length === 0) {
          ignored.set(run.id, { id: run.id, age_minutes: Math.floor(age) });
          continue;
        }
      }
      active.add(run.id);
      ignored.delete(run.id);
    }
  }
  return { active: [...active], ignored: [...ignored.values()].filter(run => !active.has(run.id)) };
}

/** Reporting failure is explicit and cannot authorize dispatch. */
export function ciOccupancyReport(config: FactoryConfig, projectId?: string) {
  return Object.fromEntries(Object.entries(config.projects).filter(([id, project]) =>
    (projectId === undefined || projectId === id) && project.githubReadiness?.ciSource).map(([id]) => {
    try { return [id, { status: 'available', ...ciOccupancy(config, id) }]; }
    catch { return [id, { status: 'unavailable', active: null, ignored: [] }]; }
  }));
}
