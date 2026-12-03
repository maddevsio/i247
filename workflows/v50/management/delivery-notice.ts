import { roleAgent } from './role-thread.ts';
import { runtime, scope, taskOperations } from '../shared.ts';
import type { CandidateProgress } from '../task-implementation/checkpoint.ts';

type DeliveryProgress = CandidateProgress & { terminal: NonNullable<CandidateProgress['terminal']> };
type Candidate = { repository: string; pr: number; ci: { base: string | null; tested: string | null } };

export function terminalDeliveryProgress(issue: number, candidate: Candidate, stage: string | undefined, reason: string | null): DeliveryProgress {
  const repository = `https://github.com/${candidate.repository}`;
  const links = `${repository}/issues/${issue} and ${repository}/pull/${candidate.pr}`;
  const report = reason ? `Delivery refused for ${links}. ${reason}` : `Delivery verified for ${links}. The pull request merged and the issue closed.`;
  return { ...candidate.ci, stage, runId: null, delivery: true, terminal: { reason, report, notified: false, receipt: undefined } };
}

export function* notifyTerminalDelivery(paths: NoticeContext, round: string,
  assignment: typeof scope.Type, progress: DeliveryProgress,
  escalate?: () => Generator<T3Effect<unknown>, string | null, unknown>) {
  const name = `${round}-notify-delivery-outcome`;
  const receipt = { run: paths.run, name, threadId: paths.coordinator.threadId };
  const prepared = yield* prepareNotice(paths, round, assignment, progress, receipt);
  if (prepared.stopped || (escalate && (yield* escalate()))) return true;
  if (prepared.notified) return false;
  const acknowledgment = yield* roleAgent(name, {
    thread: paths.coordinator,
    brief: `${progress.terminal.report} Confirm receipt by returning received: true.`,
    returns: Schema.Struct({ received: Schema.Literal(true) }),
  });
  if (acknowledgment.outcome === 'failed') {
    if (progress.terminal.reason) return false;
    return yield* T3.stop(acknowledgment.reason);
  }
  return yield* saveNotice(paths, `${round}-confirm-delivery-notice`, assignment, {
    ...progress, terminal: { ...progress.terminal, receipt, notified: true },
  });
}

type NoticeContext = typeof runtime.Type & { run: string; coordinator: T3Thread };
type NoticeReceipt = NonNullable<DeliveryProgress['terminal']['receipt']>;

function prepareNotice(paths: NoticeContext, round: string, assignment: typeof scope.Type, progress: DeliveryProgress, receipt: NoticeReceipt) {
  return T3.step(`${round}-prepare-delivery-notice`, { returns: Schema.Struct({ stopped: Schema.Boolean, notified: Schema.Boolean }) },
    Effect.tryPromise(async () => {
      const { terminal } = progress;
      const notified = terminal.notified || await reconcileNotice(paths.runtimeRoot, terminal.receipt);
      const operations = await taskOperations(paths.runtimeRoot);
      const stopped = await operations.saveQueueCandidateOnStop(paths.configPath, assignment, {
        ...progress, terminal: { ...terminal, notified, receipt: notified ? terminal.receipt : receipt },
      });
      return { stopped, notified };
    }));
}

async function reconcileNotice(root: string, receipt: NoticeReceipt | undefined) {
  if (!receipt) return false;
  const source = new URL('../runtime/workflow-receipts.js', root);
  const { confirmedDeliveryNotice } = await import(source.href) as typeof import('../../../src/runtime/workflow-receipts.js');
  return confirmedDeliveryNotice(receipt);
}

function saveNotice(paths: typeof runtime.Type, step: string, assignment: typeof scope.Type, progress: CandidateProgress) {
  return T3.step(step, { returns: Schema.Boolean }, Effect.tryPromise(async () =>
    (await taskOperations(paths.runtimeRoot)).saveQueueCandidateOnStop(paths.configPath, assignment, progress)));
}
