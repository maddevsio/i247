import { roleAgent } from './role-thread.ts';
import { runtime, scope, taskOperations } from '../shared.ts';
import type { CandidateProgress } from '../task-implementation/checkpoint.ts';

type DeliveryProgress = CandidateProgress & { terminal: NonNullable<CandidateProgress['terminal']> };
type Candidate = { repository: string; pr: number; ci: { base: string | null; tested: string | null } };

type NoticeOutcome = { status: 'delivered' | 'refused' | 'exhausted'; reason: string | null };

export function terminalDeliveryProgress(issue: number, candidate: Candidate, stage: string | undefined, outcome: NoticeOutcome): DeliveryProgress {
  const repository = `https://github.com/${candidate.repository}`;
  const links = `${repository}/issues/${issue} and ${repository}/pull/${candidate.pr}`;
  const { status, reason } = outcome;
  const summaries = {
    delivered: `Delivery verified for ${links}. The pull request merged and the issue closed.`,
    refused: `Delivery refused for ${links}.`,
    exhausted: `Delivery attempts ended for ${links}. The delivery outcome remains unverified.`,
  };
  const report = reason ? `${summaries[status]} ${reason}` : summaries[status];
  return { ...candidate.ci, stage, runId: null, delivery: true, terminal: { reason, report, notified: false, receipt: undefined } };
}

export function* notifyTerminalDelivery(paths: NoticeContext, round: string,
  assignment: typeof scope.Type, progress: DeliveryProgress,
  escalate?: () => Generator<T3Effect<unknown>, string | null, unknown>) {
  let pending = progress;
  for (let attempt = 1; ; attempt++) {
    const step = attempt === 1 ? round : `${round}-notice-${attempt}`;
    const name = `${step}-notify-delivery-outcome`;
    const receipt = { run: paths.run, name, threadId: paths.coordinator.threadId };
    const prepared = yield* prepareNotice(paths, step, assignment, pending, receipt);
    if (prepared.stopped || (attempt === 1 && escalate && (yield* escalate()))) return true;
    if (prepared.notified) return false;
    const acknowledgment = yield* roleAgent(name, {
      thread: paths.coordinator,
      brief: `${progress.terminal.report} Confirm receipt by returning received: true.`,
      returns: Schema.Struct({ received: Schema.Literal(true) }),
    });
    pending = { ...progress, terminal: { ...progress.terminal, receipt } };
    if (acknowledgment.outcome === 'done') {
      return yield* saveNotice(paths, `${step}-confirm-delivery-notice`, assignment, {
        ...pending, terminal: { ...pending.terminal, notified: true },
      });
    }
    yield* T3.wait(`${step}-wait-delivery-notice`, { returns: Schema.String, timeout: '5 seconds' });
  }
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
