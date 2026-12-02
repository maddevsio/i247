import { periodicOperations, periodicRolePasses, periodicRoute } from './management/periodic-role.ts';
import { deliverManagementBlockers } from './management/blockers.ts';
import { queuePasses } from './management/queue.ts';
import { candidateReceipt, guardedDelivery } from './management/delivery.ts';
import { continuousRolePasses } from './management/role-pass.ts';
import { coordinatorFlowPasses, observeCoordinatorReadiness } from './management/coordinator-flow.ts';
import { notificationReceipt } from './notification.ts';
import { openRole, runtime, scope, taskOperations } from './shared.ts';
import { task } from './task-implementation/task.ts';
import { intervals, observationOperations, readHost, roleBudget, roleRoute, sensorOperations } from './management/observation.ts';

const route = Schema.Struct({
  project: Schema.String, repository: Schema.String, run: Schema.String,
  supervisor: roleRoute, coordinator: roleRoute, intervals: Schema.NullOr(intervals), contextBudget: roleBudget, capacity: Schema.NullOr(Schema.Number),
  periodic: Schema.Array(periodicRoute),
  declarative: Schema.optional(Schema.Struct({ delivery: Schema.Struct({ ...roleRoute.fields, stage: Schema.String, projectMerge: Schema.Boolean }), blocker: roleRoute })),
  sensors: Schema.Struct({ supervisor: Schema.Array(Schema.String), coordinator: Schema.Array(Schema.String) }),
});
const titleSuffixLength = 8;

type Runtime = typeof runtime.Type;
type ManagementRoute = typeof route.Type;

export default T3.workflow(
  "i247-management",
  { version: 41, payload: Schema.Struct({
    ...runtime.fields,
    project: Schema.String,
    issue: Schema.optional(Schema.Number),
  }) },
  Effect.fn(function* ({ configPath, runtimeRoot, launcherPath, issue }: Runtime & { issue?: number }, context: T3RunContext) {
    yield* T3.title(context.id.slice(0, titleSuffixLength));
    const paths = { configPath, runtimeRoot, launcherPath };
    const selected = yield* T3.step("resolve-management-roles", { returns: route }, Effect.tryPromise(async () => {
      const operations = await taskOperations(runtimeRoot);
      const route = await operations.managementRoute(configPath);
      const contextBudget = (await observationOperations(runtimeRoot)).managementContextSettings(configPath);
      const [supervisor, coordinator] = (await sensorOperations(runtimeRoot)).boundedManagementSensorLists(configPath, [route.supervisor.role, route.coordinator.role], ['host-load']);
      const periodic = (await periodicOperations(paths)).managementPeriodicRoles(configPath)
        .map(entry => ({ ...entry, key: entry.key, session: entry.session }));
      return { ...route, declarative: route.declarative, periodic, contextBudget, capacity: operations.managementQueueCapacity(configPath), sensors: { supervisor, coordinator } };
    }));
    if (context.id !== selected.run) return yield* T3.stop("Management execution does not match the authorized i247 run");
    if (!managementHasWork(selected, issue)) return yield* T3.stop("No owner-selected issue is configured");

    const flowScope = { ...paths, run: selected.run };
    const initialFlow = selected.declarative || selected.capacity ? { recorded: [] } : yield* observeCoordinatorReadiness(flowScope, "initial", []);

    const supervisor = yield* openManagementRole("supervisor-briefing", paths, selected, selected.supervisor, issue);
    const coordinator = yield* openManagementRole("coordinator-briefing", paths, selected, selected.coordinator, issue);
    if (selected.declarative) return yield* manageDeclarative(paths, selected, supervisor, coordinator);
    const claimed = issue === undefined ? null : yield* claimAssignment(paths, selected.run, selected.repository, issue, supervisor, coordinator);
    const { assignment, work } = selectedTask(paths, claimed?.assignment ?? undefined);
    const periodic = periodicPasses(paths, selected, supervisor, coordinator);
    if (!selected.intervals) return yield* manageSelectedTask(paths, selected, coordinator, periodic, assignment, work, claimed?.blocked ?? undefined);

    const legacyPass = (role: string, start: () => ReturnType<typeof continuousRolePasses>) =>
      selected.periodic.some(entry => entry.role === role) ? [] : [start()];
    const cycle = { ...paths, run: selected.run, contextBudget: selected.contextBudget, issue };
    return yield* Effect.all([
      ...periodic,
      ...(assignment ? [recordContinuousTask(paths, assignment, work[0])] : []),
      ...(selected.capacity ? [queuePasses({ ...flowScope, project: selected.project, repository: selected.repository, waitMs: selected.intervals.coordinatorWaitMs, role: selected.coordinator.role, coordinator, supervisor })]
        : [coordinatorFlowPasses(flowScope, selected.intervals.coordinatorWaitMs, initialFlow.recorded)]),
      ...legacyPass(selected.supervisor.role, () => continuousRolePasses({ ...cycle, direction: "scope", audience: selected.supervisor.role, waitMs: selected.intervals!.supervisorWaitMs, thread: supervisor, sensors: selected.sensors.supervisor })),
      ...legacyPass(selected.coordinator.role, () => continuousRolePasses({ ...cycle, direction: "execution", audience: selected.coordinator.role, waitMs: selected.intervals!.coordinatorWaitMs, thread: coordinator, sensors: selected.sensors.coordinator })),
    ], { concurrency: 'unbounded' });
  }),
);

function managementHasWork(selected: ManagementRoute, issue: number | undefined) {
  return issue !== undefined || Boolean(selected.declarative) || Boolean(selected.intervals) || selected.periodic.length > 0;
}

const readyPollMs = 300_000;

function* manageDeclarative(paths: Runtime, selected: ManagementRoute, supervisor: T3Thread, coordinator: T3Thread) {
  const { delivery, blocker } = selected.declarative!;
  // Keep the assignment conversation available while the same role handles recurring work or delivery.
  const threads = new Map([[selected.supervisor.role, supervisor]]);
  const managed = selected.periodic.filter(schedule => schedule.session === 'managed');
  for (const role of [delivery, blocker, ...managed]) {
    if (threads.has(role.role)) continue;
    const thread = yield* openManagementRole(`briefing-${role.role}`, paths, selected, role, undefined);
    threads.set(role.role, thread);
  }
  const schedules = selected.periodic.map(role => periodicRolePasses(paths, selected.project, selected.run, role,
    role.reportTo ? threads.get(role.reportTo) : undefined, role.session === 'managed' ? threads.get(role.role) : undefined));
  return yield* Effect.all([
    ...schedules,
    deliverManagementBlockers(paths, selected.run, blocker.role, threads.get(blocker.role)!, readyPollMs),
    queuePasses({
      ...paths, run: selected.run, project: selected.project, repository: selected.repository,
      waitMs: readyPollMs, coordinator, supervisor, role: selected.coordinator.role,
      delivery: { role: delivery.role, stage: delivery.stage, projectMerge: delivery.projectMerge, thread: threads.get(delivery.role)! },
    }),
  ], { concurrency: 'unbounded' });
}

function selectedTask(paths: Runtime, assignment?: typeof scope.Type) {
  const work = assignment ? [T3.invoke("run-assigned-task", task, { ...paths, assignment, recheck: undefined, resume: undefined }, {
    key: `assignment-${assignment.run}-${assignment.issue}`,
  })] : [];
  return { assignment, work };
}

function periodicPasses(paths: Runtime, selected: ManagementRoute, supervisor: T3Thread, coordinator: T3Thread) {
  const recipients = new Map([[selected.supervisor.role, supervisor], [selected.coordinator.role, coordinator]]);
  return selected.periodic.map(role => periodicRolePasses(paths, selected.project, selected.run, role,
    role.reportTo ? recipients.get(role.reportTo) : undefined));
}

function* manageSelectedTask(paths: Runtime, selected: ManagementRoute, coordinator: T3Thread,
  periodic: ReturnType<typeof periodicPasses>, assignment: typeof scope.Type | undefined,
  work: ReturnType<typeof selectedTask>['work'], blocked?: string) {
  if (!periodic.length) return yield* deliverSelectedTask();
  return yield* Effect.all([...periodic, ...(assignment ? [Effect.gen(deliverSelectedTask)] : [])], { concurrency: 'unbounded' });

  function* deliverSelectedTask() {
    if (!assignment) return yield* T3.stop(blocked ?? 'Coordinator did not select the owner-approved issue');
    const finished = yield* work[0];
    if (finished.outcome !== 'completed') return yield* T3.stop(finished.reason);
    return yield* guardedDelivery('deliver-admitted-task', paths, { ...assignment, requirements: finished.value.requirements }, finished.value, selected.coordinator.role, coordinator);
  }
}

function* openManagementRole(step: string, paths: Runtime, selected: ManagementRoute, role: typeof roleRoute.Type, issue: number | undefined) {
  const target = { project: selected.project, model: role.model, title: `i247 ${role.role}` };
  if (issue !== undefined) return yield* openRole(step, paths.configPath, paths.launcherPath, role.role, issue, target);
  const opened = yield* T3.agent(step, {
    ...target,
    brief: `Read AGENTS.md and use Node.js to run the i247 launcher at ${JSON.stringify(paths.launcherPath)} with arguments briefing --role ${role.role} --config ${JSON.stringify(paths.configPath)} --section all. Confirm full briefing read as briefingRead.`,
    returns: Schema.Struct({ briefingRead: Schema.Boolean }),
  });
  if (!opened.value.briefingRead) return yield* T3.stop(`Briefing was not confirmed for ${role.role}`);
  return opened.thread;
}

function* claimAssignment(paths: Runtime, run: string, repository: string, issue: number, supervisor: T3Thread, coordinator: T3Thread) {
  const observation = yield* readHost("observe-host-load", paths.runtimeRoot);
  const issueUrl = `https://github.com/${repository}/issues/${issue}`;
  const briefing = yield* T3.agent("supervisor-scope", {
    thread: supervisor,
    brief: `Read ${issueUrl}. Summarize the existing owner-approved scope and any reported blocker. Return outcome observed for a confirmed scope, blocked for a reported blocker, or unknown when verification is unavailable. Host sensor: ${JSON.stringify(observation)}. Keep this step read-only.`,
    returns: Schema.Struct({ summary: Schema.String, outcome: Schema.Union([Schema.Literal("observed"), Schema.Literal("blocked"), Schema.Literal("unknown")]) }),
  });
  yield* T3.step("notify-supervisor-result", { returns: notificationReceipt }, Effect.tryPromise(async () => {
    return (await taskOperations(paths.runtimeRoot)).notifySupervisorResult(paths.configPath, run, issue, briefing.thread);
  }));
  const choice = yield* T3.agent("coordinator-assignment", {
    thread: coordinator,
    brief: `Check ${issueUrl}. Supervisor observation: ${briefing.value.summary}. If this owner-selected issue is ready, return its number as issue. Return zero if blocked. The workflow confirms GitHub scope and records the assignment.`,
    returns: Schema.Struct({ issue: Schema.Number }),
  });
  if (choice.value.issue !== issue) return null;
  return yield* T3.step("assign-approved-issue", {
    returns: Schema.Struct({ assignment: Schema.NullOr(scope), blocked: Schema.NullOr(Schema.String) }),
  }, Effect.tryPromise(async () => {
    return (await taskOperations(paths.runtimeRoot)).observeWorkflowClaim(paths.configPath, issue, choice.thread);
  }));
}

function recordContinuousTask(paths: Runtime, assignment: typeof scope.Type, work: T3Effect<
  { outcome: 'completed'; value: typeof candidateReceipt.Type } | { outcome: 'stopped' | 'skipped' | 'cancelled'; reason: string }
>) {
  return Effect.gen(function* () {
    const finished = yield* work;
    return yield* T3.step('record-continuous-task-outcome', { returns: Schema.Boolean }, Effect.tryPromise(async () => {
      const result = finished.outcome === 'completed' ? { candidate: finished.value } : { reason: finished.reason };
      return (await observationOperations(paths.runtimeRoot)).recordManagementTaskOutcome(paths.configPath, assignment, result);
    }));
  });
}
