import { runtime, scope } from '../shared.ts';
import { checkpoint } from './checkpoint.ts';

export const submission = Schema.Struct({ pr: Schema.Number, head: Schema.String });
export const candidateType = Schema.Struct({ ...submission.fields, repository: Schema.String });
const registration = Schema.Union([
  Schema.Struct({ candidate: candidateType }),
  Schema.Struct({ refusal: Schema.String }),
  Schema.Struct({ retryAfterMs: Schema.Number }),
  Schema.Struct({ reconcile: Schema.String, retiredHead: Schema.String }),
  Schema.Struct({ blocked: Schema.String }),
  Schema.Struct({ stopped: Schema.Literal(true), retiredHead: Schema.String }),
]);
const registrationAttempts = 3;
const requirementsRetryMs = 60_000;

type Register = (signal: AbortSignal) => Promise<typeof registration.Type>;

export function* recordImplementation({ pr, head }: typeof submission.Type, attempt: number, seenHeads: ReadonlySet<string>, register: Register) {
  let lastApprovalBlocker: string | undefined;
  for (let retry = 0; retry < registrationAttempts; retry++) {
    const checkpointName = `record-candidate-${attempt}${retry ? `-retry-${retry}` : ''}`;
    const observed = yield* checkpoint(checkpointName, registration, async signal => {
      if (!Number.isSafeInteger(pr) || pr <= 0) return { refusal: `Expected a positive PR number, received ${pr}.` };
      if (!/^[a-f0-9]{40}$/.test(head)) return { refusal: 'Expected a full 40-character GitHub head SHA.' };
      if (seenHeads.has(head)) return { refusal: 'The implementer returned an already evaluated head.' };
      return register(signal);
    });
    if (!('retryAfterMs' in observed) && !('blocked' in observed)) return observed;
    lastApprovalBlocker = 'blocked' in observed ? observed.blocked : undefined;
    if (retry + 1 < registrationAttempts) {
      const wait = ('retryAfterMs' in observed ? observed.retryAfterMs : requirementsRetryMs) * 2 ** retry;
      yield* T3.wait(`${checkpointName}-wait`, { returns: Schema.String, timeout: `${wait} millis` });
    }
  }
  return yield* T3.stop(lastApprovalBlocker ?? 'GitHub remained unavailable while registering the PR. Verify the current PR and assigned head before retrying.');
}

type Candidate = typeof candidateType.Type;
type Input = typeof runtime.Type & { assignment: typeof scope.Type; recheck?: { ordinal: number }; resume?: { candidate: Candidate | null; reconciliation?: { retiredHead: string }; recoveryHead?: string; replacementHead?: string } };

export function workerOps(input: typeof runtime.Type) {
  return import(new URL('../task/workflow-implementation.js', input.runtimeRoot).href) as Promise<typeof import('../../../src/task/workflow-implementation.js')>;
}

export function replacementCorrection(input: Input) {
  const candidate = input.resume?.candidate;
  const head = input.resume?.replacementHead;
  return candidate && head && candidate.head !== head
    ? { candidate, rework: `Re-register the verified replacement head ${head} on this same PR.` }
    : undefined;
}

export function* implementationAttempt(input: Input, worker: T3Thread, request: Parameters<typeof requestImplementation>[2]) {
  if (input.resume?.candidate && !input.resume.reconciliation && request.attempt === 0) return { candidate: input.resume.candidate };
  return yield* requestImplementation(input, worker, request);
}

function* requestImplementation(input: Input, worker: T3Thread, { prior, rework, attempt, seenHeads, route }: {
  prior: Candidate | undefined; rework: string; attempt: number; seenHeads: ReadonlySet<string>; route: { repository: string; branch: string; base: string; localCheck: string };
}) {
    const { assignment } = input;
    const step = attempt ? `rework-implementation-${attempt}` : 'implement-approved-issue';
    const recovered = input.resume?.recoveryHead;
    const recoveryBrief = recovered ? `Recover your existing local work at ${recovered} from the retained worktree. Verify the commit before proceeding and preserve it. ` : '';
    const work = yield* T3.agent(step, {
      thread: worker,
      brief: prior
        ? `Revise PR https://github.com/${prior.repository}/pull/${prior.pr} at ${prior.head}. ${rework} Stay within approved issue #${assignment.issue}. Run make ${route.localCheck} and push a new commit to the same branch and PR. Return its number and full head SHA as pr and head. Leave CI, decisions and delivery to the workflow.`
        : `Implement only the approved scope at https://github.com/${route.repository}/issues/${assignment.issue}. ${recoveryBrief}${rework ? `Previous submission refused: ${rework} ` : ''}Run make ${route.localCheck}, push ${route.branch} and open one ready PR into ${route.base} with a separate Closes #${assignment.issue} line. Return pr and full head SHA. Leave CI, decisions and delivery to the workflow.`,
      returns: submission,
    });
    const replacement = input.resume?.replacementHead;
    if (prior && prior === input.resume?.candidate && replacement && prior.head !== replacement && work.value.head !== replacement) {
      return { refusal: `Submit the verified replacement head ${replacement} on the assigned PR.` };
    }
    const candidateRework = prior ? { attempt, previous: prior } : null;
    return yield* recordImplementation(work.value, attempt, seenHeads, async signal =>
      (await workerOps(input)).registerImplementation(input.configPath, assignment, work.thread, work.value, candidateRework, step, signal, input.recheck?.ordinal));
}

