const scope = Schema.Struct({
  run: Schema.String,
  issue: Schema.Number,
  requirements: Schema.String,
});
const runtime = Schema.Struct({ configPath: Schema.String, runtimeRoot: Schema.String });
const model = Schema.Struct({ instanceId: Schema.String, model: Schema.String });
const routeSchema = Schema.Struct({
  role: Schema.String,
  project: Schema.String,
  repository: Schema.String,
  base: Schema.String,
  branch: Schema.String,
  model,
});
const threadSchema = Schema.Struct({ threadId: Schema.String, environment: Schema.String });
const submissionSchema = Schema.Struct({ pr: Schema.Number, head: Schema.String });
const candidateSchema = Schema.Struct({ repository: Schema.String, ...submissionSchema.fields });

const ciReceipt = Schema.Struct({
  status: Schema.String,
  reason: Schema.String,
  tested: Schema.NullOr(Schema.String),
  base: Schema.NullOr(Schema.String),
  run: Schema.NullOr(Schema.String),
  waitMs: Schema.Number,
  attempts: Schema.Number,
  wait: Schema.Boolean,
});

const decisionRoute = Schema.Struct({
  role: Schema.String,
  positive: Schema.String,
  negative: Schema.String,
  model,
});
const deliveryReceipt = Schema.Struct({ review: Schema.String, acceptance: Schema.String, ci: ciReceipt });
const decisionResult = Schema.Struct({ approved: Schema.Boolean, publication: Schema.String });

const observerSnapshot = Schema.Struct({
  source: Schema.String,
  observedAt: Schema.String,
  load5: Schema.NullOr(Schema.Number),
  reason: Schema.NullOr(Schema.String),
});
const managementRole = Schema.Struct({ role: Schema.String, model });

const taskPayload = Schema.Struct({ ...runtime.fields, assignment: scope });

export const task = T3.workflow(
  "i247-task",
  { version: 7, payload: taskPayload },
  Effect.fn(function* ({ configPath, runtimeRoot, assignment }) {
    const current = yield* T3.step("reconcile-approved-scope", { returns: scope }, Effect.tryPromise(async () => {
      return (await taskOperations(runtimeRoot)).assignWorkflowTask(configPath, assignment.issue);
    }));
    if (current.run !== assignment.run || current.requirements !== assignment.requirements) {
      return yield* T3.stop("Assignment or approved requirements changed");
    }
    const route = yield* T3.step("resolve-implementer", { returns: routeSchema }, Effect.tryPromise(async () => {
      return (await implementationOperations(runtimeRoot)).implementationRoute(configPath, assignment.issue);
    }));
    const worker = yield* openRole("open-implementer", configPath, route.role, assignment.issue, {
      project: route.project,
      title: `i247 implementer #${assignment.issue}`,
      model: route.model,
      workspace: { type: "worktree", baseRef: `origin/${route.base}`, branch: route.branch, startFromOrigin: true },
    });
    yield* T3.step("bind-implementer-receipt", { returns: threadSchema }, Effect.tryPromise(async () => {
      return (await implementationOperations(runtimeRoot)).bindImplementation(configPath, assignment, worker);
    }));
    const submitted = yield* T3.agent("implement-approved-issue", {
      thread: worker,
      brief: [
        `Read https://github.com/${route.repository}/issues/${assignment.issue} and implement only its approved scope in your assigned worktree.`,
        `Run make quick, push ${route.branch}, and open one ready PR into ${route.base} with a separate line Closes #${assignment.issue}.`,
        "Return the PR number as pr and the full pushed commit SHA as head. Leave CI dispatch, review, acceptance and merge to the workflow.",
      ].join("\n"),
      returns: submissionSchema,
    });
    const candidate = yield* T3.step("verify-submitted-pr", { returns: candidateSchema }, Effect.tryPromise(async () => {
      return (await implementationOperations(runtimeRoot)).submitImplementation(configPath, assignment, submitted.thread, submitted.value);
    }));
    const checked = yield* waitForCandidateCi(runtimeRoot, configPath, assignment, candidate);
    if (checked.status !== "success") return yield* T3.stop(`Candidate CI ${checked.status}: ${checked.reason}`);
    const reviewed = yield* runDecision(runtimeRoot, configPath, route.project, assignment, candidate, "review");
    if (!reviewed.approved) return yield* T3.stop(`Review requested changes: ${reviewed.publication}`);
    const accepted = yield* runDecision(runtimeRoot, configPath, route.project, assignment, candidate, "acceptance");
    if (!accepted.approved) return yield* T3.stop(`Acceptance refused: ${accepted.publication}`);
    const admission = yield* T3.step("check-delivery-admission", { returns: deliveryReceipt }, Effect.tryPromise(async () => {
      return (await decisionOperations(runtimeRoot)).checkWorkflowDeliveryAdmission(configPath, assignment, candidate);
    }));
    return { status: "accepted", ...candidate, ...admission };
  }),
);

export default T3.workflow(
  "i247-management",
  { version: 7, payload: Schema.Struct({
    ...runtime.fields,
    project: Schema.String,
    supervisorWaitMs: Schema.Number,
    coordinatorWaitMs: Schema.Number,
    issue: Schema.optional(Schema.Number),
  }) },
  Effect.fn(function* ({ configPath, runtimeRoot, issue }) {
    if (issue === undefined) return yield* T3.stop("No owner-selected issue is configured");
    const input = yield* T3.step("resolve-management-roles", {
      returns: Schema.Struct({ project: Schema.String, repository: Schema.String, supervisor: managementRole, coordinator: managementRole }),
    }, Effect.tryPromise(async () => {
      return (await taskOperations(runtimeRoot)).managementRoute(configPath);
    }));
    const observation = yield* observeHost(runtimeRoot);
    const issueUrl = `https://github.com/${input.repository}/issues/${issue}`;
    const supervisorThread = yield* openManagementRole("supervisor-briefing", configPath, issue, input.project, input.supervisor);
    const briefing = yield* T3.agent("supervisor-scope", {
      thread: supervisorThread,
      brief: `Read ${issueUrl}. Summarize the existing owner-approved scope and any reported blocker. Host sensor: ${JSON.stringify(observation)}. Keep this step read-only.`,
      returns: Schema.Struct({ summary: Schema.String }),
    });
    const coordinatorThread = yield* openManagementRole("coordinator-briefing", configPath, issue, input.project, input.coordinator);
    const coordinator = yield* T3.agent("coordinator-assignment", {
      thread: coordinatorThread,
      brief: `Check ${issueUrl}. Supervisor observation: ${briefing.value.summary}. If this owner-selected issue is ready, return its number as issue. Return zero if blocked. The workflow confirms GitHub scope and records the assignment.`,
      returns: Schema.Struct({ issue: Schema.Number }),
    });
    if (coordinator.value.issue !== issue) return yield* T3.stop("Coordinator did not select the owner-approved issue");
    const assignment = yield* T3.step("assign-approved-issue", { returns: scope }, Effect.tryPromise(async () => {
      return (await taskOperations(runtimeRoot)).claimWorkflowTask(configPath, issue, coordinator.thread);
    }));
    return yield* T3.invoke("run-assigned-task", task, { configPath, runtimeRoot, assignment }, {
      key: `assignment-${assignment.run}-${assignment.issue}`,
    });
  }),
);

function implementationOperations(path: string) {
  return import(new URL('workflow-implementation.js', path).href) as Promise<typeof import('../src/runtime/workflow-implementation.js')>;
}

function* waitForCandidateCi(path: string, configPath: string, assignment: typeof scope.Type, candidate: typeof candidateSchema.Type) {
  const read = (dispatch: boolean) => Effect.tryPromise(async () => {
    const { checkWorkflowCi } = await import(new URL('workflow-ci.js', path).href) as typeof import('../src/runtime/workflow-ci.js');
    return checkWorkflowCi(configPath, assignment, candidate, dispatch);
  });
  let result = yield* T3.step("observe-or-dispatch-ci", { returns: ciReceipt }, read(true));
  const { attempts, waitMs } = result;
  for (let attempt = 1; attempt <= attempts && result.wait; attempt++) {
    yield* T3.wait(`wait-for-candidate-ci-${attempt}`, { returns: Schema.String, timeout: `${waitMs} milliseconds` });
    result = yield* T3.step(`observe-candidate-ci-${attempt}`, { returns: ciReceipt }, read(false));
  }
  return result;
}

function* runDecision(path: string, configPath: string, project: string, assignment: typeof scope.Type, candidate: typeof candidateSchema.Type, purpose: "review" | "acceptance") {
  const route = yield* T3.step(`resolve-${purpose}`, { returns: decisionRoute }, Effect.tryPromise(async () => {
    const runtime = await decisionOperations(path);
    return runtime.decisionRoute(configPath, purpose);
  }));
  const thread = yield* openRole(`briefing-${purpose}`, configPath, route.role, assignment.issue, {
    project,
    title: `i247 ${purpose} #${assignment.issue}`,
    model: route.model,
    workspace: { type: "worktree", baseRef: candidate.head, branch: `i247/issue-${assignment.issue}-${purpose}`, startFromOrigin: false },
  });
  const decision = yield* T3.agent(`decision-${purpose}`, {
    thread,
    brief: [
      `Examine only the exact candidate ${candidate.head} in this isolated worktree.`,
      `Read the scope at https://github.com/${candidate.repository}/issues/${assignment.issue} and the PR at https://github.com/${candidate.repository}/pull/${candidate.pr}.`,
      purpose === "review" ? "Independently review the diff and the evidence of technical correctness." : "Independently verify the product acceptance criteria. Include a nonempty ## Checked section in the notes.",
      `Return head, notes and verdict ${route.positive} or ${route.negative}. Leave all edits, GitHub writes and merge to the owning workflow operations.`,
    ].join("\n"),
    returns: Schema.Struct({ head: Schema.String, verdict: Schema.String, notes: Schema.String }),
  });
  return yield* T3.step(`publish-${purpose}`, { returns: decisionResult }, Effect.tryPromise(async () => {
    const runtime = await decisionOperations(path);
    return runtime.publishWorkflowDecision(configPath, assignment, candidate, purpose, decision.thread);
  }));
}

function decisionOperations(path: string) {
  return import(new URL('workflow-decisions.js', path).href) as Promise<typeof import('../src/runtime/workflow-decisions.js')>;
}

function taskOperations(path: string) {
  return import(new URL('workflow-task-admission.js', path).href) as Promise<typeof import('../src/runtime/workflow-task-admission.js')>;
}

function openManagementRole(step: string, configPath: string, issue: number, project: string, route: typeof managementRole.Type) {
  return openRole(step, configPath, route.role, issue, { project, model: route.model, title: `i247 ${route.role} · #${issue}` });
}

function* openRole(step: string, configPath: string, role: string, issue: number, target: T3AgentTarget) {
  const opened = yield* T3.agent(step, {
    ...target,
    brief: `Read AGENTS.md and run i247 briefing --role ${role} --issue ${issue} --config ${JSON.stringify(configPath)} --section all. Confirm full briefing read as briefingRead. Leave assignments, edits and publication for a separate step.`,
    returns: Schema.Struct({ briefingRead: Schema.Boolean }),
  });
  if (!opened.value.briefingRead) return yield* T3.stop(`Briefing was not confirmed for ${role}`);
  return opened.thread;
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
