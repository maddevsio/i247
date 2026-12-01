import { runtime, scope, taskOperations } from '../shared.ts';
import { checkpoint, savedForRestart } from './checkpoint.ts';

type Input = typeof runtime.Type & { assignment: typeof scope.Type };

export function reconciliationBrief(input: Input, worker: T3Thread, role: string) {
  const { assignment, configPath, launcherPath } = input;
  const quote = (value: string) => "'" + value.replaceAll("'", "'\"'\"'") + "'";
  return `Approved requirements changed to ${assignment.requirements}. Before continuing, run ${quote(launcherPath)} task-reconcile --config ${quote(configPath)} --role ${quote(role)} --session ${quote(worker.threadId)} --issue ${assignment.issue} --format json. Confirm the returned requirements SHA matches, then continue on this assignment and submit a fresh head.`;
}

type Reconciliation = { retiredHead: string };

function operations(input: Input) {
  const source = new URL('../task/workflow-requirements.js', input.runtimeRoot);
  return import(source.href) as Promise<typeof import('../../../src/task/workflow-requirements.js')>;
}

export function* restoreReconciliation(input: Input) {
  const result = yield* checkpoint('restore-approved-requirements', Schema.Union([
    Schema.Struct({ requirements: Schema.String }), Schema.Struct({ blocked: Schema.String }), Schema.Struct({ stopped: Schema.Literal(true) }),
  ]), async () => (await operations(input)).observeRequirementsChange(input.configPath, input.assignment));
  if ('stopped' in result) return yield* T3.stop(savedForRestart);
  if ('blocked' in result) return yield* T3.stop(result.blocked);
  return { ...input.assignment, requirements: result.requirements };
}

async function saveReconciliation(input: Input, reconciliation: Reconciliation) {
  if (input.assignment.run.endsWith(`/issue-${input.assignment.issue}`)) {
    await (await taskOperations(input.runtimeRoot)).saveQueueCandidateOnStop(input.configPath, input.assignment, reconciliation);
  }
}

export function* confirmReconciliationMayStart(input: Input, attempt: number, reconciling: Reconciliation | undefined) {
  if (!reconciling) return;
  const stopped = yield* checkpoint(`reconcile-stop-${attempt}`, Schema.Boolean, async () => {
    if (!(await operations(input)).workflowReconciliationStopped(input.configPath)) return false;
    await saveReconciliation(input, reconciling);
    return true;
  });
  if (stopped) return yield* T3.stop(savedForRestart);
}

export function* stopReconciliation(input: Input, retiredHead: string) {
  yield* checkpoint('save-reconciliation-on-stop', Schema.Boolean, async () => {
    await saveReconciliation(input, { retiredHead });
    return true;
  });
  return yield* T3.stop(savedForRestart);
}
