import { VerbRefusal } from '../../model/verb-refusal.js';
import { invocationConfigFlag } from '../../config/source.js';
import type { FactoryConfig } from '../../config/config.js';
import { observeT3ScheduleDestination, writeT3Schedule } from './observe.js';
import { scheduleDestination, t3SchedulePlan } from './schedule-plan.js';
import { scheduleStatus } from '../../schedules/schedule-observations.js';

type Status = ReturnType<typeof scheduleStatus>;
type Row = Status['schedules'][number];
type Plan = ReturnType<typeof t3SchedulePlan>;
type Candidate = Plan['candidates'][number];
type Report = { id: string; status: string; next: string; desired?: Plan['desired']; candidates?: Candidate[]; environmentId?: string };

function applyHint(config: FactoryConfig, row: Row) {
  return `i247 schedule apply${invocationConfigFlag(config)} --id ${row.id} --role ${row.desired.owner} --session <actual-T3-thread-id>`;
}

function classify(config: FactoryConfig, row: Row, plan: Plan, environmentId: string): Report {
  const { desired, candidates } = plan;
  const [candidate] = candidates;
  const report = { id: row.id, desired, candidates, environmentId };
  if (candidates.length > 1) return { ...report, status: 'mismatch', next: 'Resolve multiple T3 tasks for this declaration by ID before applying.' };
  if (candidate?.differences.length) {
    return { ...report, status: 'mismatch', next: 'Reconcile the differing fields of the observed T3 task by ID, then rerun diagnostics.' };
  }
  if (candidate && candidate.task.enabled === desired.enabled) return { ...report, status: 'match', next: 'Reuse the observed T3 schedule.' };
  const status = candidate ? 'paused' : 'missing';
  return { ...report, status, next: applyHint(config, row) };
}

async function inspect(config: FactoryConfig, row: Row): Promise<Report> {
  let threadId: string;
  try { threadId = scheduleDestination(row); }
  catch (error) { return { id: row.id, status: 'unbound', next: (error as Error).message }; }
  try {
    const observation = await observeT3ScheduleDestination(threadId);
    return classify(config, row, t3SchedulePlan(config.id, row, observation), observation.environmentId);
  } catch (error) {
    const message = (error as Error).message;
    if (message.startsWith('T3_THREAD_NOT_FOUND:')) return { id: row.id, status: 'unbound', next: `${message}. Observe the correct recipient and reconcile its binding.` };
    return { id: row.id, status: 'unreachable', next: `${message}. Verify the local T3 runtime and authentication, then rerun diagnostics.` };
  }
}

export function selectT3Schedule(config: FactoryConfig, id: string, status = scheduleStatus(config)) {
  const row = status.schedules.find(entry => entry.id === id && entry.desired.backend === 't3');
  if (!row) throw new VerbRefusal(`No configured T3 schedule with ID ${id}; inspect scheduling.schedules in i247 config reference.`);
  return row;
}

export function inspectT3Schedules(config: FactoryConfig, rows: Row[]) {
  return Promise.all(rows.map(row => inspect(config, row)));
}

export function renderT3Schedule(report: Report) {
  const candidates = report.candidates?.map(({ task, differences }) =>
    `${task.id} (${task.enabled ? 'enabled' : 'paused'}${differences.length ? `; differs: ${differences.join(', ')}` : ''})`).join(', ');
  const desired = report.status === 'missing' || report.status === 'mismatch' ? `\nparameters: ${JSON.stringify(report.desired)}` : '';
  return `${report.id}: ${report.status}${candidates ? ` · ${candidates}` : ''}${desired}\nnext: ${report.next}`;
}

export async function applyT3Schedule(config: FactoryConfig, row: Row) {
  const before = await inspect(config, row);
  if (before.status === 'match') return { ...before, action: 'reused' };
  if (before.status !== 'paused' && before.status !== 'missing') throw new VerbRefusal(renderT3Schedule(before));
  const task = before.candidates![0]?.task;
  const desired = before.desired!;
  requireFutureSchedule(desired);
  const request = task
    ? { tag: 'scheduledTasks.setEnabled' as const, payload: { id: task.id, enabled: true } }
    : { tag: 'scheduledTasks.upsert' as const, payload: desired };
  const expectedId = task?.id ?? `scheduled-task:${desired.commandId}`;
  let failure: string | undefined;
  try { await writeT3Schedule(before.environmentId!, request); }
  catch (error) {
    failure = (error as Error).message;
    if (failure.startsWith('T3_AUTH_FAILED:')) throw error;
  }
  const after = await inspect(config, row);
  if (verified(after, before.environmentId!, expectedId)) {
    return { ...after, action: task ? 'enabled' : 'created' };
  }
  throw new VerbRefusal(`T3 apply could not be verified${failure ? ` (${failure})` : ''}. Reobserved after the write attempt. ${renderT3Schedule(after)}`);
}

function requireFutureSchedule(desired: NonNullable<Report['desired']>) {
  if (desired.enabled && desired.schedule.type === 'once' && Date.parse(desired.schedule.runAt) <= Date.now()) {
    throw new VerbRefusal('The configured one-time T3 schedule is in the past; confirm its prior outcome or configure a future time.');
  }
}

function verified(after: Report, environment: string, id: string) {
  return after.status === 'match' && after.environmentId === environment && after.candidates![0].task.id === id;
}
