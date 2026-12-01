import { runtime, scope } from './v9/shared.ts';

const worker = Schema.Struct({ threadId: Schema.String, environment: Schema.String });
const submission = Schema.Struct({ pr: Schema.Number, head: Schema.String });
const payload = Schema.Struct({ ...runtime.fields, assignment: scope, worker, requirements: Schema.String });

function operations(path: string) {
  return import(new URL('../runtime/recover-implementation.js', path).href) as Promise<typeof import('../src/runtime/recover-implementation.js')>;
}

const recover = Effect.fn(function* (input: typeof payload.Type, context: T3RunContext) {
  const recoveredScope = Schema.Struct({ assignment: scope, repository: Schema.String, base: Schema.String, branch: Schema.String });
  const recovery = yield* T3.step('refresh-approved-scope', { returns: recoveredScope }, Effect.tryPromise(async () => (await operations(input.runtimeRoot)).beginImplementationRecovery(input, context.id)));
  const work = yield* T3.agent('implement-refreshed-issue', {
    thread: input.worker,
    brief: `The approved issue changed. Read https://github.com/${recovery.repository}/issues/${input.assignment.issue} again and implement its updated requirements in the existing ${recovery.branch} worktree. Run make quick and submit one ready PR to ${recovery.base} with Closes #${input.assignment.issue}. Return its positive PR number and full head SHA.`,
    returns: submission,
  });
  return yield* T3.step('record-recovered-candidate', { returns: Schema.Struct({ ...submission.fields, repository: Schema.String }) },
    Effect.tryPromise(async () => (await operations(input.runtimeRoot)).finishImplementationRecovery(input, context.id, recovery.assignment, work.value)));
});

export default T3.workflow('i247-recover-implementation', { version: 1, payload }, recover);
