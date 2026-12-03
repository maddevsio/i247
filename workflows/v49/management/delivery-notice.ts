import { roleTurn } from './role-thread.ts';
import { runtime, scope, taskOperations } from '../shared.ts';
import type { CandidateProgress } from '../task-implementation/checkpoint.ts';

type DeliveryProgress = CandidateProgress & { terminal: NonNullable<CandidateProgress['terminal']> };
type Candidate = { repository: string; pr: number; ci: { base: string | null; tested: string | null } };

export function terminalDeliveryProgress(issue: number, candidate: Candidate, stage: string | undefined, reason: string | null): DeliveryProgress {
  const repository = `https://github.com/${candidate.repository}`;
  const links = `${repository}/issues/${issue} and ${repository}/pull/${candidate.pr}`;
  const report = reason ? `Delivery refused for ${links}. ${reason}` : `Delivery verified for ${links}. The pull request merged and the issue closed.`;
  return { ...candidate.ci, stage, runId: null, delivery: true, terminal: { reason, report, notified: false } };
}

export function* notifyTerminalDelivery(paths: typeof runtime.Type & { coordinator: T3Thread }, round: string,
  assignment: typeof scope.Type, progress: DeliveryProgress) {
  const { terminal } = progress;
  if (yield* saveNotice(paths, `${round}-save-delivery-outcome`, assignment, progress)) return true;
  if (terminal.notified) return false;
  yield* roleTurn(paths.coordinator, T3.agent(`${round}-notify-delivery-outcome`, {
    thread: paths.coordinator,
    brief: `${terminal.report} Confirm receipt by returning received: true.`,
    returns: Schema.Struct({ received: Schema.Literal(true) }),
  }));
  return yield* saveNotice(paths, `${round}-confirm-delivery-notice`, assignment, {
    ...progress, terminal: { ...terminal, notified: true },
  });
}

function saveNotice(paths: typeof runtime.Type, step: string, assignment: typeof scope.Type, progress: CandidateProgress) {
  return T3.step(step, { returns: Schema.Boolean }, Effect.tryPromise(async () =>
    (await taskOperations(paths.runtimeRoot)).saveQueueCandidateOnStop(paths.configPath, assignment, progress)));
}
