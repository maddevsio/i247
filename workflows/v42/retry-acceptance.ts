import { model, runtime, scope } from './shared.ts';

const candidateSchema = Schema.Struct({ repository: Schema.String, pr: Schema.Number, head: Schema.String });
const route = Schema.Struct({ project: Schema.String, role: Schema.String, model, positive: Schema.String, negative: Schema.String, rejection: Schema.String, base: Schema.String, tested: Schema.String });
const revisionSchema = Schema.Struct({ base: Schema.String, tested: Schema.String });
const payload = Schema.Struct({ ...runtime.fields, assignment: scope, candidate: candidateSchema, revision: revisionSchema });
const decision = Schema.Struct({ approved: Schema.Boolean, publication: Schema.String });
const ci = Schema.Struct({
  status: Schema.String, reason: Schema.String, tested: Schema.NullOr(Schema.String), base: Schema.NullOr(Schema.String),
  run: Schema.NullOr(Schema.String),
});

function operations(path: string) {
  return import(new URL('../publication/workflow-decisions.js', path).href) as Promise<typeof import('../../src/publication/workflow-decisions.js')>;
}

export default T3.workflow(
  'i247-retry-acceptance',
  { version: 42, payload },
  Effect.fn(function* ({ configPath, runtimeRoot, launcherPath, assignment, candidate, revision }: typeof payload.Type, context: T3RunContext) {
    const role = yield* T3.step('verify-original-refusal-and-candidate', { returns: Schema.NullOr(route) }, Effect.tryPromise(async () => {
      return (await operations(runtimeRoot)).acceptanceRetryRoute(configPath, assignment, candidate, revision, context.id);
    }));
    if (!role) return yield* T3.stop('Acceptance retry execution does not match the authorized i247 run');
    const { thread: acceptor } = yield* T3.agent('briefing-acceptance', {
      project: role.project, model: role.model, title: `i247 acceptance retry #${assignment.issue}`,
      workspace: { type: 'worktree', baseRef: candidate.head, branch: `i247/issue-${assignment.issue}-acceptance-retry-${revision.base}-${revision.tested}`, startFromOrigin: false },
      brief: `Read AGENTS.md. Run Node.js with the verified launcher ${JSON.stringify(launcherPath)} and arguments briefing --role ${role.role} --issue ${assignment.issue} --config ${JSON.stringify(configPath)} --section all. Confirm briefingRead only after reading it. Leave evaluation and publication for later steps.`,
      returns: Schema.Struct({ briefingRead: Schema.Literal(true) }),
    });
    const observed = yield* T3.agent('decision-acceptance', {
      thread: acceptor,
      brief: [
        `Independently verify the acceptance criteria at https://github.com/${candidate.repository}/issues/${assignment.issue} for https://github.com/${candidate.repository}/pull/${candidate.pr} at exact head ${candidate.head} against base ${role.base}, tested commit ${role.tested}.`,
        `Read the previous refusal at ${role.rejection}. The prior evidence stays published. Check any unresolved criterion and use the current exact CI. Run full make quick if your verification calls for it. State actual observations and commands in a nonempty ## Checked section.`,
        `Return the full head, base, tested, notes and verdict ${role.positive} or ${role.negative}. The workflow owns publication and delivery admission.`,
      ].join('\n'),
      returns: Schema.Struct({ head: Schema.String, base: Schema.String, tested: Schema.String, notes: Schema.String, verdict: Schema.String }),
    });
    const published = yield* T3.step('publish-acceptance-retry', { returns: decision }, Effect.tryPromise(async () => {
      return (await operations(runtimeRoot)).publishAcceptanceRetry(configPath, assignment, candidate, revision, observed.thread);
    }));
    if (!published.approved) return yield* T3.stop(`Acceptance retry refused: ${published.publication}`);
    return yield* T3.step('check-delivery-admission', {
      returns: Schema.Struct({ ...candidateSchema.fields, status: Schema.String, review: Schema.String, acceptance: Schema.String, ci }),
    }, Effect.tryPromise(async signal => {
      const admission = await (await operations(runtimeRoot)).checkWorkflowDeliveryAdmission(configPath, assignment, candidate, signal);
      return { status: 'accepted', ...candidate, ...admission };
    }));
  }),
);
