const scope = Schema.Struct({
  run: Schema.String,
  issue: Schema.Number,
  requirements: Schema.String,
});
const runtime = Schema.Struct({
  configPath: Schema.String,
  taskAdmission: Schema.String,
});
const taskPayload = Schema.Struct({ ...runtime.fields, assignment: scope });

export const task = T3.workflow(
  "i247-task",
  { version: 2, payload: taskPayload },
  Effect.fn(function* ({ configPath, taskAdmission, assignment }) {
    const current = yield* T3.step("reconcile-approved-scope", { returns: scope }, Effect.tryPromise(async () => {
      const { assignWorkflowTask } = await import(taskAdmission) as typeof import('../src/runtime/workflow-task-admission.js');
      return assignWorkflowTask(configPath, assignment.issue);
    }));
    if (current.run !== assignment.run || current.requirements !== assignment.requirements) {
      return yield* T3.stop("Assignment or approved requirements changed");
    }
    return { status: "admitted", ...current };
  }),
);

export default T3.workflow(
  "i247-management",
  { version: 2, payload: Schema.Struct({
    ...runtime.fields,
    project: Schema.String,
    supervisorWaitMs: Schema.Number,
    coordinatorWaitMs: Schema.Number,
    issue: Schema.optional(Schema.Number),
  }) },
  Effect.fn(function* ({ configPath, taskAdmission, issue }) {
    if (issue === undefined) return yield* T3.stop("No owner-selected issue is configured");
    const assignment = yield* T3.step("assign-approved-issue", { returns: scope }, Effect.tryPromise(async () => {
      const { assignWorkflowTask } = await import(taskAdmission) as typeof import('../src/runtime/workflow-task-admission.js');
      return assignWorkflowTask(configPath, issue);
    }));
    return yield* T3.invoke("run-assigned-task", task, { configPath, taskAdmission, assignment }, {
      key: `assignment-${assignment.run}-${assignment.issue}`,
    });
  }),
);
