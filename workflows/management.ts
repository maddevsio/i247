import { model, openRole, runtime, scope, taskOperations } from './v9/shared.ts';
import { task } from './v12/task.ts';

const observerSnapshot = Schema.Struct({
  source: Schema.String,
  observedAt: Schema.String,
  load5: Schema.NullOr(Schema.Number),
  reason: Schema.NullOr(Schema.String),
});
const managementRole = Schema.Struct({ role: Schema.String, model });

export default T3.workflow(
  "i247-management",
  { version: 12, payload: Schema.Struct({
    ...runtime.fields,
    project: Schema.String,
    issue: Schema.optional(Schema.Number),
  }) },
  Effect.fn(function* ({ configPath, runtimeRoot, launcherPath, issue }) {
    if (issue === undefined) return yield* T3.stop("No owner-selected issue is configured");
    const input = yield* T3.step("resolve-management-roles", {
      returns: Schema.Struct({ project: Schema.String, repository: Schema.String, supervisor: managementRole, coordinator: managementRole }),
    }, Effect.tryPromise(async () => {
      return (await taskOperations(runtimeRoot)).managementRoute(configPath);
    }));
    const observation = yield* observeHost(runtimeRoot);
    const issueUrl = `https://github.com/${input.repository}/issues/${issue}`;
    const supervisorThread = yield* openManagementRole("supervisor-briefing", configPath, launcherPath, issue, input.project, input.supervisor);
    const briefing = yield* T3.agent("supervisor-scope", {
      thread: supervisorThread,
      brief: `Read ${issueUrl}. Summarize the existing owner-approved scope and any reported blocker. Host sensor: ${JSON.stringify(observation)}. Keep this step read-only.`,
      returns: Schema.Struct({ summary: Schema.String }),
    });
    const coordinatorThread = yield* openManagementRole("coordinator-briefing", configPath, launcherPath, issue, input.project, input.coordinator);
    const coordinator = yield* T3.agent("coordinator-assignment", {
      thread: coordinatorThread,
      brief: `Check ${issueUrl}. Supervisor observation: ${briefing.value.summary}. If this owner-selected issue is ready, return its number as issue. Return zero if blocked. The workflow confirms GitHub scope and records the assignment.`,
      returns: Schema.Struct({ issue: Schema.Number }),
    });
    if (coordinator.value.issue !== issue) return yield* T3.stop("Coordinator did not select the owner-approved issue");
    const assignment = yield* T3.step("assign-approved-issue", { returns: scope }, Effect.tryPromise(async () => {
      return (await taskOperations(runtimeRoot)).claimWorkflowTask(configPath, issue, coordinator.thread);
    }));
    return yield* T3.invoke("run-assigned-task", task, { configPath, runtimeRoot, launcherPath, assignment }, {
      key: `assignment-${assignment.run}-${assignment.issue}`,
    });
  }),
);

function openManagementRole(step: string, configPath: string, launcherPath: string, issue: number, project: string, route: typeof managementRole.Type) {
  return openRole(step, configPath, launcherPath, route.role, issue, { project, model: route.model, title: `i247 ${route.role} · #${issue}` });
}

function observeHost(runtimeRoot: string) {
  return T3.step("observe-host-load", { returns: observerSnapshot }, Effect.tryPromise(async () => {
    const source = "host-load";
    const observedAt = new Date().toISOString();
    try {
      const { hostLoadSensor } = await import(new URL('../sensors/host-load.js', runtimeRoot).href) as typeof import('../src/sensors/host-load.js');
      const { load5 } = hostLoadSensor.schema.parse(hostLoadSensor.read());
      return { source, observedAt, load5, reason: load5 === null ? "host load unavailable" : null };
    } catch {
      return { source, observedAt, load5: null, reason: "host load observation failed" };
    }
  }));
}
