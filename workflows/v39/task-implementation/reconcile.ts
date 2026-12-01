import { runtime, scope, taskOperations } from '../shared.ts';
import { checkpoint, savedForRestart } from './checkpoint.ts';

type Input = typeof runtime.Type & { assignment: typeof scope.Type };

export function reconciliationBrief(input: Input, worker: T3Thread, role: string) {
  const { assignment, configPath, launcherPath } = input;
  const quote = (value: string) => "'" + value.replaceAll("'", "'\"'\"'") + "'";
  return `Approved requirements changed to ${assignment.requirements}. Before continuing, run ${quote(launcherPath)} task-reconcile --config ${quote(configPath)} --role ${quote(role)} --session ${quote(worker.threadId)} --issue ${assignment.issue} --format json. Confirm the returned requirements SHA matches, then continue on this assignment and submit a fresh head.`;
}

export function* confirmReconciliationMayStart(input: Input, attempt: number, reconciling: boolean, hasCandidate: boolean) {
  if (!reconciling) return;
  const stopped = yield* checkpoint(`reconcile-stop-${attempt}`, Schema.Boolean, async () => {
    const source = new URL('../task/workflow-requirements.js', input.runtimeRoot);
    const operations = await import(source.href) as typeof import('../../../src/task/workflow-requirements.js');
    if (!operations.workflowReconciliationStopped(input.configPath)) return false;
    if (hasCandidate && input.assignment.run.endsWith(`/issue-${input.assignment.issue}`)) {
      await (await taskOperations(input.runtimeRoot)).saveQueueCandidateOnStop(input.configPath, input.assignment);
    }
    return true;
  });
  if (stopped) return yield* T3.stop(savedForRestart);
}
