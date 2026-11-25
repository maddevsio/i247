const scope = Schema.Struct({
  run: Schema.String,
  issue: Schema.Number,
  requirements: Schema.String,
});
const runtime = Schema.Struct({
  configPath: Schema.String,
  taskAdmission: Schema.String,
  implementation: Schema.String,
});
const routeSchema = Schema.Struct({
  project: Schema.String,
  repository: Schema.String,
  base: Schema.String,
  branch: Schema.String,
  instanceId: Schema.String,
  model: Schema.String,
});
const threadSchema = Schema.Struct({ threadId: Schema.String, environment: Schema.String });
const submissionSchema = Schema.Struct({ pr: Schema.Number, head: Schema.String });
const candidateSchema = Schema.Struct({ repository: Schema.String, ...submissionSchema.fields });

const taskPayload = Schema.Struct({ ...runtime.fields, assignment: scope });

export const task = T3.workflow(
  "i247-task",
  { version: 3, payload: taskPayload },
  Effect.fn(function* ({ configPath, taskAdmission, implementation, assignment }) {
    const current = yield* T3.step("reconcile-approved-scope", { returns: scope }, Effect.tryPromise(async () => {
      const { assignWorkflowTask } = await import(taskAdmission) as typeof import('../src/runtime/workflow-task-admission.js');
      return assignWorkflowTask(configPath, assignment.issue);
    }));
    if (current.run !== assignment.run || current.requirements !== assignment.requirements) {
      return yield* T3.stop("Assignment or approved requirements changed");
    }
    const route = yield* T3.step("resolve-implementer", { returns: routeSchema }, Effect.tryPromise(async () => {
      return (await implementationOperations(implementation)).implementationRoute(configPath, assignment.issue);
    }));
    const worker = yield* T3.agent("open-implementer", {
      project: route.project,
      title: `i247 implementer #${assignment.issue}`,
      model: { instanceId: route.instanceId, model: route.model },
      workspace: { type: "worktree", baseRef: `origin/${route.base}`, branch: route.branch, startFromOrigin: true },
      brief: "This is the role-binding step. Acknowledge that your task worktree is ready. Do not edit files, push or open a PR before the next step.",
      returns: Schema.Struct({ acknowledgement: Schema.String }),
    });
    yield* T3.step("bind-implementer-receipt", { returns: threadSchema }, Effect.tryPromise(async () => {
      return (await implementationOperations(implementation)).bindImplementation(configPath, assignment, worker.thread);
    }));
    const submitted = yield* T3.agent("implement-approved-issue", {
      thread: worker.thread,
      brief: [
        `Read AGENTS.md and run i247 briefing --role implementer --issue ${assignment.issue} before editing.`,
        `Read https://github.com/${route.repository}/issues/${assignment.issue} and implement only its approved scope in your assigned worktree.`,
        `Run make quick, push ${route.branch}, and open one ready PR into ${route.base} with a separate line Closes #${assignment.issue}.`,
        "Return the PR number as pr and the full pushed commit SHA as head. Leave CI dispatch, review, acceptance and merge to the workflow.",
      ].join("\n"),
      returns: submissionSchema,
    });
    const candidate = yield* T3.step("verify-submitted-pr", { returns: candidateSchema }, Effect.tryPromise(async () => {
      return (await implementationOperations(implementation)).submitImplementation(configPath, assignment, submitted.thread, submitted.value);
    }));
    return { status: "candidate-recorded", ...candidate };
  }),
);

export default T3.workflow(
  "i247-management",
  { version: 3, payload: Schema.Struct({
    ...runtime.fields,
    project: Schema.String,
    supervisorWaitMs: Schema.Number,
    coordinatorWaitMs: Schema.Number,
    issue: Schema.optional(Schema.Number),
  }) },
  Effect.fn(function* ({ configPath, taskAdmission, implementation, issue }) {
    if (issue === undefined) return yield* T3.stop("No owner-selected issue is configured");
    const assignment = yield* T3.step("assign-approved-issue", { returns: scope }, Effect.tryPromise(async () => {
      const { assignWorkflowTask } = await import(taskAdmission) as typeof import('../src/runtime/workflow-task-admission.js');
      return assignWorkflowTask(configPath, issue);
    }));
    return yield* T3.invoke("run-assigned-task", task, { configPath, taskAdmission, implementation, assignment }, {
      key: `assignment-${assignment.run}-${assignment.issue}`,
    });
  }),
);

function implementationOperations(path: string) {
  return import(path) as Promise<typeof import('../src/runtime/workflow-implementation.js')>;
}
