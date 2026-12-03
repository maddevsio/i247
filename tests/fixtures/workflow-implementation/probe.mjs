import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

const failure = process.argv[2];
const stopDuringReport = failure === 'resume-cancel-stop-race';
const cancelledOnStop = failure === 'resume-cancel-stop' || stopDuringReport;
const missingBriefing = failure === 'declarative-missing-briefing';
const coreSections = ['Checks and next action', 'Workflow route', 'Role rules', 'Project and role context'];
const managementContext = failure === 'management-role-context';
const projectBaseMoves = failure === 'declarative-project-base-refresh';
const projectDelivery = failure === 'declarative-project-delivery' || projectBaseMoves || managementContext;
const deliveryCorrection = failure === 'declarative-delivery-correction';
const productRejection = failure === 'declarative-product-rejection';
const declarativeQueue = failure === 'declarative-ready-docs' || missingBriefing || projectDelivery || deliveryCorrection || productRejection;
const stopOnReviewRework = failure === 'declarative-review-rework-stop';
const declarativeReadFailure = failure === 'declarative-ci-transient' || failure === 'declarative-ci-infra-blocker';
const confirmedCiFailure = failure === 'declarative-ci-confirmed-failure';
const declarativeStartupOutage = failure === 'declarative-ci-startup-outage';
const decisionRevisionMoves = failure === 'declarative-decision-revision-change';
const resumeReplacement = failure === 'resume-replacement-head';
const resumeConflict = failure === 'resume-review-conflict';
const declarative = resumeConflict || resumeReplacement || declarativeQueue || stopOnReviewRework || declarativeReadFailure || confirmedCiFailure || declarativeStartupOutage || decisionRevisionMoves || ['declarative-green', 'declarative-rework'].includes(failure);
const configuredRoute = {
  initial: 'edit-docs',
  stages: [
    { id: 'edit-docs', operation: 'implementation', transitions: [{ when: 'candidate-recorded', to: 'verify-head' }] },
    { id: 'verify-head', operation: 'ci', transitions: [{ when: 'exact-head-ci-passed', to: 'independent-review' }, { when: 'candidate-changes-required', to: 'edit-docs' }] },
    { id: 'independent-review', operation: 'review', transitions: [
      { when: 'review-approved', to: declarativeQueue && !projectDelivery ? 'product-check' : 'ship' },
      { when: 'review-requested-changes', to: 'edit-docs' },
    ] },
    { id: 'product-check', operation: 'acceptance', transitions: [{ when: 'product-accepted', to: 'ship' }] },
    { id: 'ship', operation: 'delivery', transitions: [{ when: 'base-ci-refresh-required', to: 'verify-head' }] },
  ],
};
if (resumeConflict) {
  configuredRoute.stages[0].transitions[0].to = 'independent-review';
  configuredRoute.stages[1].transitions[0].to = 'ship';
  configuredRoute.stages[2].transitions[0].to = 'verify-head';
}
const reworkLimit = failure === 'infinite' ? 'infinite' : failure === 'acceptance-limit' ? 5 : 1;
const sandbox = mkdtempSync(join(tmpdir(), 'i247-task-loop-'));
const before = declarativeQueue ? documentationCommit(sandbox) : 'a'.repeat(40);
const after = (failure === 'infinite' ? '3' : 'b').repeat(40);
const headFor = attempt => attempt === 0 ? before : ['a', 'b', 'e', 'f', '1', '2', '3'][attempt].repeat(40);
let recorded;
const scopeChanged = ['approved-scope-change', 'approved-scope-stop', 'approved-scope-resume'].includes(failure);
const revisedScope = 'new-approved-scope';
const invalidQueue = failure === 'queue-invalid-exhausted';
const worker = { threadId: 'same-worker', environment: 'sandbox' };
const supervisor = { ...worker, threadId: 'supervisor' };
const assignment = { run: declarative || ['resume-candidate', 'resume-local-commit', 'stop-pending-ci', 'stop-after-resumed-rework'].includes(failure) ? 'management-run/issue-878' : 'management-run', issue: 878, requirements: 'approved-scope' };
const loadedRoute = declarativeQueue ? await loadDocumentationRoute() : undefined;

async function loadDocumentationRoute() {
  const { parseDocument } = await import('yaml');
  const { loadConfig } = await import('../../../src/config/file.ts');
  const { coreStore } = await import('../../../src/config/state/core-store.ts');
  const { resumeOwnerStop } = await import('../../../src/state/resume.ts');
  const { managementKey, recordManagementRun } = await import('../../../src/runtime/management-state.ts');
  const { recordQueueAssignment } = await import('../../../src/runtime/management-queue-state.ts');
  const { implementationRoute } = await import('../../../src/task/workflow-implementation.ts');
  const { managementRoute } = await import('../../../src/task/workflow-task-admission.ts');
  const { managementPeriodicRoles } = await import('../../../src/runtime/management-periodic-roles.ts');
  const example = projectDelivery ? 'project-merge-with-periodic-report' : 'batch-with-acceptance';
  const doc = parseDocument(readFileSync(new URL(`../../../examples/config/${example}.yaml`, import.meta.url), 'utf8'));
  if (managementContext) {
    doc.setIn(['workflow', 'management', 'escalations', 'taskBlocked'], 'coordinator');
    doc.setIn(['workflow', 'management', 'schedules', 'guard-pass', 'reportTo'], 'coordinator');
  }
  const path = join(sandbox, 'i247.yaml');
  if (deliveryCorrection) doc.setIn(['ci', 'localCheck'], 'full');
  doc.set('state', { directory: join(sandbox, 'state') });
  doc.set('root', './documentation-checkout');
  writeFileSync(join(sandbox, 'documentation-checkout', '.gitignore'), '/state/');
  doc.set('context', {});
  for (const role of Object.keys(doc.get('roles').toJSON())) doc.deleteIn(['roles', role, 'context']);
  doc.set('t3', { environmentId: worker.environment, management: {
    ref: 'i247-management', params: { project: 'sandbox', taskBase: 'main' },
  } });
  writeFileSync(path, String(doc));
  const config = loadConfig(path);
  coreStore(config).initialize();
  resumeOwnerStop(config, `owner-resume:${config.id}`, 'Explicit fixture owner approval');
  const key = managementKey(path);
  await recordManagementRun(config, key, () => ({ runId: 'management-run', workflow: 'i247-management', status: 'running' }));
  await recordQueueAssignment(config, key, { parent: 'management-run', checkpoint: 'assign', coordinator: worker, issue: assignment.issue },
    () => ({ requirements: assignment.requirements, external: [] }));
  const management = await managementRoute(path);
  return { ...implementationRoute(path, assignment.issue),
    management, assignedBy: management.coordinator.role, delivery: management.declarative.delivery,
    schedules: managementPeriodicRoles(path) };
}
const candidate = head => ({ repository: 'team/target', pr: 17, head });
const checked = { status: 'success', reason: 'green', base: 'c'.repeat(40), tested: projectDelivery ? before : 'd'.repeat(40), run: 'https://example.invalid/ci', attempts: 1, waitMs: 1, waitMaxMs: 2, timeoutMs: 3, wait: false, rework: null, retryable: false, runId: 42 };
const overlap = failure.startsWith('overlap-');
const ordering = overlap || failure === 'sequential-review';
const conflictRework = 'Resolve the confirmed PR conflict against the current origin/main.';
const startupRecovery = failure.startsWith('infra-');
const initialRecovery = ['initial-no-run', 'initial-stale'].includes(failure);
const wrongBaseWorker = failure.startsWith('base-wrong-worker-');
const baseRecovery = wrongBaseWorker || failure === 'base-retry' || failure === 'base-fix';
const newBase = 'e'.repeat(40);
const verdictUrl = 'https://example.invalid/pr/17#decision';
const events = [];
const reviewBranches = new Set(['i247/issue-878-review']);
const ciRequests = [];
const effect = run => ({ *[Symbol.iterator]() { return yield () => run(AbortSignal.timeout(5000)); } });

const signal = new AbortController().signal;
const childEffects = [];
const runEffect = work => execute(work[Symbol.iterator]());
globalThis.Effect = {
  fn: run => run, gen: run => ({ [Symbol.iterator]: run }), tryPromise: run => effect(() => run(signal)), sync: effect,
  all: work => effect(() => Promise.all(work.map(runEffect))),
  acquireUseRelease: (acquire, use, release) => effect(async () => {
    const resource = await runEffect(acquire);
    try { return await runEffect(use(resource)); }
    finally { await runEffect(release(resource)); }
  }),
  forkChild: (work, options) => effect(() => {
    assert.equal(options.startImmediately, true);
    childEffects.push(runEffect(work));
  }),
  awaitAllChildren: work => effect(async () => {
    try {
      return await runEffect(work);
    } finally {
      await Promise.all(childEffects);
    }
  }),
  exit: work => effect(async () => {
    try {
      const value = await runEffect(work);
      return Object.assign(effect(() => value), { _tag: 'Success', value });
    } catch (error) {
      return Object.assign(effect(() => { throw error; }), { _tag: 'Failure' });
    }
  }),
};
globalThis.Schema = {
  Struct: fields => ({ fields }), NullOr: schema => schema, optional: schema => schema,
  Array: schema => [schema], Union: schemas => schemas, Literal: value => value,
  String: {}, Number: {}, Boolean: {},
};
globalThis.T3 = {
  workflow: (name, _options, run) => ({ name, run }),
  step: (name, _options, work) => effect(async () => { events.push({ name }); return execute(work[Symbol.iterator]()); }),
  agent: (name, options) => effect(() => {
    events.push({ name, thread: options.thread?.threadId, brief: options.brief });
    if (name === 'open-implementer') return { thread: worker, value: { sectionsRead: coreSections } };
    if (name === 'briefing-review' && failure === 'resume-candidate') {
      const branch = options.workspace.branch;
      assert(!reviewBranches.has(branch), `branch_already_exists: ${branch}`);
      reviewBranches.add(branch);
    }
    if (name.startsWith('briefing-')) {
      const section = name.startsWith('briefing-review') ? 'startup-review' : 'startup-acceptance';
      assert(options.brief.includes(`--section ${section}`));
      return { thread: { threadId: name, environment: 'sandbox' }, value: { sectionsRead: missingBriefing ? coreSections : ['Independent decision', ...coreSections] } };
    }
    if (name.startsWith('decision-')) {
      if (baseRecovery) assert(options.brief.includes(`against base ${newBase}`));
      if (failure === 'overlap-review' && name === 'decision-review-correction') {
        assert(options.brief.includes('Invalid verdict. Choose approve or reject.'));
        assert(options.brief.includes('< decision.json'));
        assert.equal(options.thread.threadId, 'briefing-review');
      }
      return { thread: options.thread, value: {} };
    }
    if (name === 'implement-approved-issue' || name.startsWith('rework-implementation-')) assert(options.brief.includes(`Run make ${fixture.route().localCheck}`));
    const attempt = name === 'implement-approved-issue' ? Number(failure === 'approved-scope-resume') : Number(name.split('-').at(-1));
    const invalid = invalidQueue || failure === 'invalid-exhausted' || failure === 'invalid-submission' && attempt === 0;
    return { thread: options.thread, value: { ...candidate(headFor(attempt)), ...(invalid && { pr: 0 }) } };
  }),
  invoke: (name, definition, input, options) => effect(async () => {
    events.push({ name });
    if (input.recheck) {
      assert.equal(options.key, `${input.assignment.run}/recheck-${input.recheck.ordinal}`);
      if (failure.startsWith('delivery-recheck-')) return { outcome: 'stopped', reason: 'CI failed' };
      return { outcome: 'completed', value: await execute(definition.run(input)) };
    }
    assert.equal(options.key, input.assignment.run);
    if (cancelledOnStop) return { outcome: 'cancelled', reason: 'Child cancelled' };
    if (declarativeQueue) return { outcome: 'completed', value: await execute(definition.run(input)) };
    if (invalidQueue && input.assignment.issue === assignment.issue) {
      try {
        await execute(definition.run(input));
        assert.fail('Expected the invalid submission budget to be exhausted');
      } catch (error) {
        assert.match(error.message, /Rework limit reached.*positive PR number/);
        return { outcome: 'stopped', reason: error.message };
      }
    }
    return { outcome: 'completed', value: { ...queuedCandidate(input.assignment), ci: checked } };
  }),
  wait: (name, options) => effect(() => { events.push({ name, timeout: options.timeout }); return { _tag: 'None' }; }),
  stop: reason => effect(() => { throw new Error(reason); }),
  title: value => effect(() => { events.push({ name: 'title', value }); }),
};
globalThis.T3.agent.try = (name, options) => effect(() => {
  if (name.endsWith('-notify-delivery-outcome')) {
    const first = !events.some(event => event.name.endsWith('-notify-delivery-outcome'));
    events.push({ name, thread: options.thread.threadId, brief: options.brief });
    if (['delivery-notice-refusal-failed', 'delivery-notice-refusal-confirmed-on-retry', 'delivery-notice-legacy-delivered-retry'].includes(failure) && first) {
      return { outcome: 'failed', reason: 'Coordinator could not acknowledge the outcome' };
    }
    return { outcome: 'done', thread: options.thread, value: { received: true } };
  }
  if (name.endsWith('-project-merge')) {
    assert.equal(options.thread.threadId, 'delivery-owner');
    assert(options.brief.includes(before));
    assert.match(options.brief, /management workflow admitted this exact candidate/);
    assert.match(options.brief, /Use i247 pr-status for the current workflow evidence/);
    assert.match(options.brief, /Keep all project merge checks in force/);
    events.push({ name });
    return { outcome: 'done', thread: options.thread, value: { report: 'Mock project merge completed.' } };
  }
  if (name.endsWith('-ready-observation')) {
    assert.deepEqual(options.thread, supervisor);
    events.push({ name, brief: options.brief });
    return { outcome: 'done', thread: supervisor, value: { report: 'Observed.' } };
  }
  if (name.endsWith('-intake-triage')) {
    assert.deepEqual(options.thread, supervisor);
    assert.equal(options.brief, 'READY issues in team/target awaiting intake approval: [901,902]. They have not been assigned. Flag any approval that needs a maintainer decision and continue your current supervisor work.');
    events.push({ name });
    return { outcome: 'done', thread: supervisor, value: { report: 'Issues 901 and 902 need maintainer triage.' } };
  }
  assert.deepEqual(options.thread, worker);
  events.push({ name });
  if (name.endsWith('-select')) {
    if (failure === 'queue-refill' && name === 'queue-1-select') {
      return { outcome: 'failed', reason: 'No coordinator decision recorded' };
    }
    const issues = JSON.parse(options.brief.match(/candidates: (\[[^\]]*\])/)[1]);
    return { outcome: 'done', thread: worker, value: { issues } };
  }
  if (name.endsWith('choose-base-recovery')) {
    assert(options.brief.includes(newBase));
    return { outcome: 'done', thread: wrongBaseWorker ? { ...worker, threadId: 'different-worker' } : worker, value: { action: failure.endsWith('-fix') ? 'fix' : 'retry' } };
  }
  assert(options.brief.includes(checked.run));
  if (name.endsWith('choose-startup-recovery')) {
    if (failure === 'infra-no-decision') return { outcome: 'failed', reason: 'worker returned no decision' };
    const action = failure === 'infra-invalid' ? 'acknowledge' : failure === 'infra-fix' ? 'fix' : 'retry';
    return { outcome: 'done', thread: failure === 'infra-wrong-worker' ? { ...worker, threadId: 'different-worker' } : worker, value: { action } };
  }
  return { outcome: 'done', thread: worker, value: { received: true } };
});

async function execute(iterator) {
  let step = iterator.next();
  while (!step.done) step = iterator.next(await step.value());
  return step.value;
}

const fixture = {
  savedQueue: () => [],
  retainInterrupted: () => cancelledOnStop && (!stopDuringReport || events.some(event => event.name === 'stop-before-blocker')),
  saveCandidate: () => false,
  assign: async () => assignment,
  route: () => loadedRoute ?? ({ repository: 'team/target', base: 'main', localCheck: 'check', branch: 'i247/issue-878', role: 'implementer', reviewBeforeCi: overlap, ...(declarative ? { taskRoute: configuredRoute } : {}), reworkLimit, project: 'sandbox', model: { instanceId: 'sandbox', model: 'fixture' } }),
  assignedWorker: () => worker,
  bind: async (_path, observed, thread) => { assert.deepEqual(observed, assignment); assert.deepEqual(thread, worker); return worker; },
  prepare: async (_path, observed, thread, previous) => {
    assert.deepEqual(observed, assignment);
    assert.deepEqual(thread, worker);
    assert.deepEqual(previous, recorded);
    return true;
  },
  submit: async (_path, observed, thread, value, rerun, step, checkpointSignal) => {
    assert.equal(checkpointSignal, signal);
    assert.deepEqual(thread, worker);
    assert.equal(value.pr, 17);
    if (scopeChanged && observed.requirements === assignment.requirements) {
      if (!events.some(event => event.name === 'record-candidate-0-wait')) return { blocked: 'Maintainer must reapply READY.' };
      return { reconcile: revisedScope, retiredHead: value.head };
    }
    assert.deepEqual(observed, scopeChanged ? { ...assignment, requirements: revisedScope } : assignment);
    if (rerun) {
      assert.deepEqual(rerun.previous, recorded);
      assert.equal(value.head, headFor(rerun.attempt));
    }
    assert(step === 'implement-approved-issue' || step.startsWith('rework-implementation-'));
    if (failure === 'registration-retry' && !events.some(event => event.name === 'record-candidate-0-retry-2')) {
      return { retryAfterMs: 25 };
    }
    recorded = candidate(value.head);
    return { candidate: recorded };
  },
  ci: async (_path, _assignment, selected, dispatch, options, checkpointSignal) => {
    assert.equal(checkpointSignal, signal);
    if (resumeReplacement) assert.equal(selected.head, after);
    if (ordering) {
      events.push({ name: dispatch ? 'start-ci' : 'green-ci', head: selected.head });
      if (dispatch) return { ...checked, status: 'pending', wait: true };
      assert.equal(options.retained.runId, checked.runId);
      return failure === 'overlap-stale' ? { ...checked, tested: newBase } : checked;
    }
    if (initialRecovery || baseRecovery) {
      events.push({ name: 'observe', selected, dispatch, options });
      const reads = events.filter(event => event.name === 'observe').length;
      if (initialRecovery) {
        if (reads === 1) return { ...checked, status: 'unavailable', runId: null, wait: true };
        if (reads === 2) {
          assert(dispatch);
          assert(!options.retained);
          events.push({ name: 'dispatched', previous: failure === 'initial-stale' ? 'merge_result_base_stale' : 'no-run' });
          return { ...checked, status: 'no-run', runId: null, wait: true };
        }
        assert(!dispatch);
      } else {
        if (reads === 1) return failure === 'base-retry'
          ? { ...checked, status: 'no-run', run: null, runId: null, wait: true }
          : { ...checked, status: 'pending', wait: true };
        if (reads === 2) {
          assert.equal(options.retained.base, checked.base);
          return { ...checked, status: 'stale', base: newBase, reason: 'retained_ci_base_changed' };
        }
        assert(dispatch);
        assert.equal(selected.head, failure === 'base-retry' ? before : after);
        return { ...checked, runId: 43, base: newBase };
      }
      return checked;
    }
    if (startupRecovery || declarativeStartupOutage || declarativeReadFailure || ['read-recovery', 'read-exhausted'].includes(failure)) {
      events.push({ name: 'observe', selected, dispatch, options });
      const reads = events.filter(event => event.name === 'observe').length;
      if (declarativeStartupOutage) {
        if (reads > 1) assert.equal(options.retryRun, checked.runId);
        return { ...checked, status: 'failure', reason: 'startup_failure', retryable: true };
      }
      if (startupRecovery) {
        if (reads === 1) return { ...checked, status: 'failure', reason: 'startup_failure', retryable: true };
        if (failure === 'infra-fix') {
          assert.equal(selected.head, after);
          assert.equal(options?.retryRun, undefined);
          return { ...checked, runId: 43 };
        }
        assert.equal(failure, 'infra-retry');
        assert.equal(selected.head, before);
        if (reads === 2) {
          assert.equal(options.retryRun, checked.runId);
          return { ...checked, status: 'no-run', reason: 'retry_requested', runId: null, wait: true };
        }
        assert.equal(options.afterRun, checked.runId);
        return { ...checked, runId: 43 };
      }
      assert.deepEqual(selected, candidate(before));
      if (reads === 1) return { ...checked, status: 'pending', wait: true };
      assert.equal(options.retained.runId, checked.runId);
      assert.equal(options.retained.tested, checked.tested);
      if (reads === 2 || failure === 'read-exhausted' || failure === 'declarative-ci-infra-blocker') {
        return { ...checked, status: 'unavailable', reason: 'github_read_failed', run: null, runId: null, wait: true };
      }
      return checked;
    }
    if (resumeConflict && selected.head === before) return { ...checked, base: null, tested: null, status: 'stale', reason: 'pr_conflicts', rework: conflictRework };
    if (failure === 'pr-conflict' && selected.head === before) {
      return { ...checked, status: 'stale', reason: 'pr_conflicts', rework: conflictRework };
    }
    return selected.head === before && (['ci', 'infra'].includes(failure) || confirmedCiFailure)
      ? { ...checked, status: 'failure', reason: 'unsuccessful_conclusion', rework: failure === 'ci' || confirmedCiFailure ? 'Run tests: https://example.invalid/ci' : null }
      : checked;
  },
  validateDecision: () => failure === 'overlap-review-exhausted' || failure === 'overlap-review' && !events.some(event => event.name === 'decision-review-correction')
    ? 'Invalid verdict. Choose approve or reject.' : null,
  restoreDecision: async () => null,
  decisionRoute: (_path, purpose) => ({ ...fixture.route(), role: purpose, positive: 'approve', negative: 'reject' }),
  publish: async (_path, _assignment, selected, purpose, thread, attempt, recheck, _signal, revision) => {
    const receipt = recheck ? `${purpose}-recheck-${recheck}${attempt ? `-${attempt}` : ""}` : attempt ? `${purpose}-${attempt}` : purpose;
    assert.equal(thread.threadId, `briefing-${receipt}`);
    if (failure === 'overlap-review' && purpose === 'review' && attempt === 0) {
      assert.deepEqual(revision, { base: checked.base, tested: checked.tested, correction: true });
      assert(events.some(event => event.name === 'record-review'));
    }
    if (decisionRevisionMoves && !attempt) throw new Error('Decision does not identify the current exact CI revision.');
    events.push({ name: 'decision-receipt', head: selected.head, purpose, attempt });
    const approved = failure === 'acceptance-limit' ? purpose === 'review' : selected.head === after || purpose !== (failure === 'infinite' ? 'acceptance' : failure.replace('overlap-', ''));
    const refusedProduct = productRejection && purpose === 'acceptance' && selected.head === before;
    return { approved: approved && !refusedProduct && !(failure === 'declarative-rework' && attempt === 0), publication: verdictUrl };
  },
  admit: async (_path, _assignment, selected, checkpointSignal) => {
    assert.equal(checkpointSignal, signal);
    assert.deepEqual(selected, candidate(initialRecovery || ['green', 'registration-retry', 'read-recovery', 'infra-retry', 'base-retry', 'sequential-review', 'overlap-green'].includes(failure) ? before : after));
    const fresh = events.filter(event => event.name === 'decision-receipt' && event.head === selected.head);
    assert.deepEqual(fresh.map(event => event.purpose), ['review', 'acceptance']);
    return { review: verdictUrl, acceptance: verdictUrl, ci: checked };
  },
};

const queuedCandidate = selected => ({ ...candidate(before), pr: selected.issue });

async function checkDeliveryNotice(input) {
  const confirmedOnRetry = failure === 'delivery-notice-refusal-confirmed-on-retry';
  const legacy = failure.startsWith('delivery-notice-legacy-');
  const successfulRetry = failure === 'delivery-notice-legacy-delivered-retry';
  const failedNotice = confirmedOnRetry || successfulRetry || failure === 'delivery-notice-refusal-failed';
  const refusal = !successfulRetry && (failedNotice || failure.endsWith('-refusal'));
  const beforeNotice = failure === 'delivery-notice-stop-before';
  const interrupted = failure === 'delivery-notice-interrupted-confirmation';
  const afterNotice = failure === 'delivery-notice-stop-after';
  const restarting = beforeNotice || interrupted || afterNotice;
  const coordinator = successfulRetry ? worker : { ...worker, threadId: 'current-managed-coordinator' };
  const lane = { ...queueLane(input), coordinator };
  if (!legacy) lane.delivery = { role: 'publisher', thread: supervisor, stage: 'ship' };
  const saved = { assignment, worker, candidate: candidate(before) };
  const initial = { ...checked, delivery: true };
  const reason = 'The accepted pull request was closed without merging.';
  const notices = () => events.filter(event => event.name.endsWith('-notify-delivery-outcome'));
  let progress = initial;
  let attempts = 0;
  let stopped = false;
  let released = false;
  let escalations = 0;
  let queueChecks = 0;
  let admitted = false;
  let observeReleasedSlot;
  const releasedSlotObserved = new Promise(resolve => { observeReleasedSlot = resolve; });
  Object.assign(fixture, {
    savedQueue: () => successfulRetry ? [] : [{ ...saved, progress, released }],
    admitQueue: () => {
      admitted = true;
      return assignment;
    },
    saveCandidate: (_path, _assignment, value) => {
      if (!value?.terminal) return stopped;
      if (interrupted && lane.coordinator === coordinator && value.terminal.notified) {
        throw new Error('STOP interrupted the confirmation write');
      }
      progress = value;
      if (restarting && lane.coordinator === coordinator && (beforeNotice || value.terminal.notified)) stopped = true;
      return stopped;
    },
    deliver: (_path, actor) => {
      assert.deepEqual(actor, legacy ? { role: lane.role, sessionId: coordinator.threadId } : { role: lane.delivery.role, sessionId: supervisor.threadId });
      attempts++;
      if (refusal) return { status: 'refused', reason };
      return { status: 'delivered', reason: null };
    },
    observeQueue: async () => {
      if (successfulRetry && !admitted) return { stopped: false, candidates: [assignment.issue], slots: 1, cursor: null };
      if (!released || !progress.terminal.notified) {
        assert(queueChecks++ < 100);
        await new Promise(resolve => setImmediate(resolve));
        if (successfulRetry && released) observeReleasedSlot();
        return { stopped: false, candidates: [], slots: Number(released), cursor: null };
      }
      assert.equal(notices().length, failedNotice && !confirmedOnRetry ? 2 : 1);
      return { stopped: true, candidates: [], slots: null, cursor: null };
    },
    reportOutcome: (_path, _assignment, outcome) => {
      assert(refusal);
      assert.equal(notices().length, 0);
      escalations++;
      assert.equal(outcome.reason, progress.terminal.reason);
      return true;
    },
    releaseSlot: (_path, _assignment, delivered) => {
      assert.equal(delivered, !refusal);
      assert.equal(progress.terminal.notified, false);
      assert.equal(notices().length, 0);
      assert(!released);
      released = true;
      return true;
    },
  });
  adapter('task/workflow-task-admission.js', { admitManagementQueueIssue: 'admitQueue', observeManagementQueue: 'observeQueue', releaseManagementQueueSlot: 'releaseSlot' });
  adapter('delivery/workflow-delivery.js', { attemptAcceptedWorkflowDelivery: 'deliver' });
  adapter('runtime/management-observation.js', { recordManagementTaskOutcome: 'reportOutcome' });
  if (failedNotice) {
    const wait = T3.wait;
    T3.wait = (name, options) => {
      if (!name.endsWith('-wait-delivery-notice')) return wait(name, options);
      return effect(async () => {
        assert(released);
        assert.equal(attempts, 1);
        assert.equal(progress.terminal.notified, false);
        assert.equal(progress.terminal.receipt.name, notices()[0].name);
        if (successfulRetry) await releasedSlotObserved;
        await installDeliveryJournal(lane.run, confirmedOnRetry ? notices()[0] : undefined);
        events.push({ name, timeout: options.timeout });
        return { _tag: 'None' };
      });
    };
  }
  const { queuePasses } = await import('../../../workflows/v50/management/queue.ts');
  if (interrupted) {
    await assert.rejects(runEffect(queuePasses(lane)), /STOP interrupted the confirmation write/);
    assert.equal(progress.terminal.notified, false);
  } else {
    assert.equal(await runEffect(queuePasses(lane)), 'STOP is active');
  }
  if (restarting) {
    assert.equal(released, !beforeNotice);
    assert.equal(notices().length, beforeNotice ? 0 : 1);
    if (beforeNotice || interrupted) await installDeliveryJournal(lane.run, notices()[0]);
    stopped = false;
    lane.run = 'replacement-management-run';
    lane.coordinator = { ...coordinator, threadId: 'replacement-managed-coordinator' };
    assert.equal(await runEffect(queuePasses(lane)), 'STOP is active');
  }
  assert(released);
  assert.equal(progress.terminal.notified, true);
  if (failedNotice) {
    const waits = events.filter(event => event.name.endsWith('-wait-delivery-notice'));
    assert.deepEqual(waits.map(event => event.timeout), ['5 seconds']);
    assert(notices().every(notice => notice.thread === coordinator.threadId));
    if (!confirmedOnRetry) assert.notEqual(notices()[0].name, notices()[1].name);
  }
  assert.equal(escalations, refusal ? 1 : 0);
  assert.equal(attempts, 1);
  const [notice] = notices();
  assert.equal(notice.thread, beforeNotice ? lane.coordinator.threadId : coordinator.threadId);
  assert(notice.brief.includes(`https://github.com/team/target/issues/${assignment.issue}`));
  const pr = successfulRetry ? queuedCandidate(assignment).pr : saved.candidate.pr;
  assert(notice.brief.includes(`https://github.com/team/target/pull/${pr}`));
  assert(notice.brief.includes(refusal ? reason : 'pull request merged and the issue closed'));
  if (refusal) assert.match(notice.brief, /^Delivery refused for /);
  assert(!events.some(event => event.name.endsWith('-retry')));
  if (!beforeNotice && !successfulRetry) assert(events.indexOf(notice) < events.findIndex(event => event.name === 'queue-1'));
}

async function installDeliveryJournal(runId, notice) {
  const { writeT3WorkflowJournal } = await import('./journal.ts');
  process.env.T3CODE_HOME = sandbox;
  const source = new URL('../../../src/runtime/workflow-receipts.ts', import.meta.url);
  writeFileSync(join(sandbox, 'runtime/workflow-receipts.js'), `export * from ${JSON.stringify(source.href)};`);
  const steps = notice ? [{
    name: notice.name, kind: 'agent', status: 'completed', threadId: notice.thread, environmentId: worker.environment,
    result: { received: true },
  }] : [];
  writeT3WorkflowJournal(sandbox, [{ run: { runId, workflow: 'i247-management', parentRunId: null, status: 'stopped' }, steps }], runId);
}

async function checkQueueDelivery(input) {
  const parallel = failure.startsWith('parallel-delivery');
  const restoring = failure === 'resume-delivery' || cancelledOnStop;
  const stageFailure = failure === 'delivery-stage-exhausted';
  const closureFailure = failure === 'delivery-closure-exhausted';
  const recheckSuspended = failure === 'delivery-recheck-suspended';
  const notices = () => events.filter(event => event.name.endsWith('-notify-delivery-outcome'));
  const count = parallel || restoring ? 2 : 1;
  let refreshed = { ...checked, base: 'e'.repeat(40), tested: 'f'.repeat(40), runId: 43 };
  let headBase = checked.base;
  let attempts = 0;
  const released = [];
  let started = 0;
  let both;
  const accepted = new Promise(resolve => { both = resolve; });
  const savedAssignment = { ...assignment, run: `${assignment.run}/issue-${assignment.issue}` };
  Object.assign(fixture, {
    savedQueue: () => restoring ? Array.from({ length: count }, (_, index) => {
      const issue = savedAssignment.issue + index;
      const task = { ...savedAssignment, issue, run: `${assignment.run}/issue-${issue}` };
      return { assignment: task, candidate: queuedCandidate(task), worker, progress: { ...checked, delivery: !cancelledOnStop } };
    }) : [],
    observeQueue: async (_path, _parent, cursor, signal) => {
      assert(signal instanceof AbortSignal);
      if (restoring) return { stopped: true, candidates: [], slots: null, cursor: null };
      if (cursor === null && !events.some(event => event.name === 'queue-1-wait')) {
        return { stopped: false, candidates: [], slots: count, cursor: null };
      }
      if (events.some(event => event.name === 'queue-2-select')) return { stopped: true, candidates: [], slots: null, cursor: null };
      return { stopped: false, candidates: Array.from({ length: count }, (_, index) => assignment.issue + index), slots: count, cursor: null };
    },
    admitQueue: async (_path, { step, issue, slots }, signal) => {
      assert(signal instanceof AbortSignal);
      assert(events.some(event => event.name === step));
      assert.equal(slots, count);
      return { ...assignment, issue, run: `${assignment.run}/issue-${issue}` };
    },
    reportOutcome: async (_path, scope, { reason }) => {
      if (cancelledOnStop) {
        events.push({ name: 'stop-before-blocker' });
        throw new Error('STOP is active for this installation.');
      }
      events.push({ name: 'reported', issue: scope.issue, reason });
      return true;
    },
    releaseSlot: async (_path, scope, delivered) => {
      if (stageFailure || closureFailure || failure.startsWith('delivery-recheck-')) assert.equal(delivered, false);
      released.push(scope.issue); return true;
    },
    stage: () => {
      if (!stageFailure) return false;
      assert.equal(notices().length, 0);
      throw new Error('GitHub temporarily unavailable during batch staging');
    },
    saveCandidate: (_path, _assignment, progress) => {
      if (!recheckSuspended || !events.some(event => event.name.endsWith('-recheck-stop'))) {
        return failure === 'delivery-stop' && attempts === 1;
      }
      assert.equal(progress.delivery, true);
      assert.equal(progress.terminal, undefined);
      return true;
    },
    deliver: async (_path, actor, selected, revision, signal) => {
      assert(signal instanceof AbortSignal);
      assert.deepEqual(actor, { role: 'dispatch', sessionId: worker.threadId });
      assert.deepEqual({ repository: selected.candidate.repository, head: selected.candidate.head, pr: selected.candidate.pr }, queuedCandidate(selected.assignment));
      attempts++;
      if (closureFailure) {
        assert.equal(notices().length, 0);
        if (attempts === 1) events.push({ name: 'merged', issue: selected.assignment.issue });
        return { status: 'blocked', reason: 'GitHub merged the pull request, but issue closure is temporarily unavailable.' };
      }
      if (failure.startsWith('delivery-recheck-')) return { status: 'stale', reason: 'base moved' };
      if (!parallel && !restoring && attempts === 1) throw new Error('GitHub temporarily unavailable before merge');
      if (parallel && ++started <= count) {
        if (started === count) both();
        await accepted;
      }
      if (revision.base !== headBase) return { status: 'stale', reason: 'base moved' };
      if (!restoring) headBase = refreshed.base;
      events.push({ name: 'merged', issue: selected.assignment.issue });
      return { status: 'delivered', reason: null };
    },
    ci: async (_path, _scope, _candidate, dispatch, options, checkpointSignal) => {
      assert.equal(checkpointSignal, signal);
      ciRequests.push(dispatch);
      if (failure === 'parallel-delivery-base-moved') {
        if (ciRequests.length === 1) return { ...refreshed, status: 'pending', wait: true };
        if (ciRequests.length === 2) {
          assert.equal(options.retained.runId, refreshed.runId);
          refreshed = { ...refreshed, base: '1'.repeat(40), tested: '2'.repeat(40), runId: 44 };
          headBase = refreshed.base;
          return { ...refreshed, status: 'stale', reason: 'retained_ci_base_changed' };
        }
      }
      return refreshed;
    },
    publish: async (_path, _scope, selected, purpose, thread, attempt, ordinal) => {
      assert.equal(attempt, 0);
      assert.equal(thread.threadId, `briefing-${purpose}-recheck-${ordinal}`);
      assert.equal(selected.head, before);
      events.push({ name: 'recheck-decision', purpose });
      return { approved: true, publication: verdictUrl };
    },
  });
  adapter('runtime/management-observation.js', { readManagementRolePass: 'readPass', recordManagementTaskOutcome: 'reportOutcome' });
  adapter('task/workflow-task-admission.js', { observeManagementQueue: 'observeQueue', admitManagementQueueIssue: 'admitQueue', releaseManagementQueueSlot: 'releaseSlot' });
  adapter('delivery/workflow-delivery.js', { attemptAcceptedWorkflowDelivery: 'deliver' });
  adapter('ci/workflow-ci.js', { checkWorkflowCi: 'ci' });
  adapter('publication/workflow-decisions.js', { decisionRoute: 'decisionRoute', validateWorkflowDecision: 'validateDecision', publishWorkflowDecision: 'publish', restoreWorkflowDecision: 'restoreDecision' });
  const { queuePasses } = await import('../../../workflows/v50/management/queue.ts');
  const passes = queuePasses(queueLane(input));
  assert.equal(await execute(passes[Symbol.iterator]()), 'STOP is active');
  if (cancelledOnStop) {
    assert.deepEqual(events.filter(event => event.name.startsWith('run-queued-task-')).map(event => event.name), [`run-queued-task-${assignment.issue}`]);
    assert.equal(released.length, 0);
    assert(!events.some(event => event.name === 'reported'));
    assert.equal(events.some(event => event.name === 'stop-before-blocker'), stopDuringReport);
    return;
  }
  assert(!events.some(event => event.name === 'queue-1-select'));
  assert.equal(events.filter(event => event.name.startsWith('run-queued-task-')).length, restoring ? 0 : count);
  assert(!events.some(event => event.name === 'open-implementer'));
  assert.equal(released.length, failure === 'delivery-stop' || recheckSuspended ? 0 : count);
  if (stageFailure || closureFailure) {
    assert.equal(attempts, closureFailure ? 5 : 0);
    assert.equal(events.filter(event => event.name === 'merged').length, closureFailure ? 1 : 0);
    assert.deepEqual(events.filter(event => event.name.endsWith('-retry')).map(event => event.timeout), ['1 millis', '2 millis', '4 millis', '8 millis']);
    const escalation = events.find(event => event.name === 'reported');
    assert.match(escalation.reason, /Delivery retry budget exhausted/);
    const notice = checkQueuedDeliveryNotice(notices());
    assert(notice.brief.includes('The delivery outcome remains unverified.'));
    assert(notice.brief.includes(escalation.reason));
    assert(notice.brief.includes(closureFailure ? 'issue closure is temporarily unavailable' : 'GitHub temporarily unavailable during batch staging'));
    const lastAttempt = closureFailure ? '-deliver-5' : '-deliver-5-stage';
    const finalAttempt = events.find(event => event.name.endsWith(lastAttempt));
    assert(finalAttempt);
    assert(events.indexOf(finalAttempt) < events.indexOf(notice));
  } else if (restoring) {
    assert.equal(attempts, count);
    const steps = events.map(event => event.name);
    assert(steps.indexOf(`resume-${assignment.issue}-release`) < steps.indexOf(`resume-${assignment.issue + 1}-deliver-1`));
    assert.equal(ciRequests.length, 0);
  } else if (parallel) {
    assert.deepEqual(events.filter(event => event.name === 'recheck-decision').map(event => event.purpose), ['review', 'acceptance']);
    assert.deepEqual(ciRequests, failure === 'parallel-delivery-base-moved' ? [true, false, true] : [true]);
    assert.equal(events.filter(event => event.name === 'merged').length, 2);
  } else if (failure === 'delivery-recheck-stopped') {
    assert.deepEqual(events.filter(event => event.name === 'reported'), [{ name: 'reported', issue: assignment.issue, reason: 'CI failed' }]);
    const notice = checkQueuedDeliveryNotice(notices());
    assert.match(notice.brief, /^Delivery refused for .*CI failed/);
    const recheck = events.find(event => event.name === `run-queued-recheck-${assignment.issue}-1`);
    assert(recheck);
    assert(events.indexOf(recheck) < events.indexOf(notice));
  } else if (recheckSuspended) {
    assert(events.some(event => event.name.endsWith('-recheck-stop')));
    assert(!events.some(event => event.name === 'reported'));
    assert.equal(notices().length, 0);
  } else {
    assert(events.some(event => event.name === 'queue-2-878-deliver-1-retry'));
  }
}

function checkQueuedDeliveryNotice(notices) {
  assert.equal(notices.length, 1);
  const [notice] = notices;
  assert.equal(notice.thread, worker.threadId);
  assert(notice.brief.includes(`https://github.com/team/target/issues/${assignment.issue}`));
  assert(notice.brief.includes(`https://github.com/team/target/pull/${queuedCandidate(assignment).pr}`));
  return notice;
}

async function checkQueueContinuity(input) {
  const interruptedAdmission = failure === 'queue-admission-failure';
  const firstIssue = assignment.issue;
  let finishFirst;
  const firstDelivery = new Promise(resolve => { finishFirst = resolve; });
  const released = [];
  let observations = 0;
  Object.assign(fixture, {
    observeQueue: async () => {
      if (failure === 'queue-refill' && !events.some(event => event.name === 'queue-1-wait')) {
        return { stopped: false, candidates: [firstIssue], slots: 2, cursor: null };
      }
      observations++;
      if (observations === 1) {
        if (!interruptedAdmission) {
          assert(events.some(event => event.name === 'queue-1-select'));
          assert(!events.some(event => event.name.includes('-admit-') || event.name.startsWith('run-queued-task-')));
        }
        return { stopped: false, candidates: interruptedAdmission ? [firstIssue, firstIssue + 1] : [firstIssue], slots: 2, cursor: null };
      }
      assert(!released.includes(firstIssue));
      if (observations === 2) return { stopped: false, candidates: [firstIssue + 1], slots: 1, cursor: null };
      if (!released.includes(firstIssue + 1)) {
        await new Promise(resolve => setImmediate(resolve));
        observations--;
        return { stopped: false, candidates: [], slots: 0, cursor: null };
      }
      if (observations === 3) return { stopped: false, candidates: [firstIssue + 2], slots: 1, cursor: null };
      finishFirst();
      return { stopped: true, candidates: [], slots: null, cursor: null };
    },
    admitQueue: async (_path, { step, issue }) => {
      assert(events.some(event => event.name === step));
      if (interruptedAdmission && issue === firstIssue + 1) {
        assert(events.some(event => event.name === `run-queued-task-${firstIssue}`));
        throw new Error('Admission transport failed after the first assignment');
      }
      return { ...assignment, issue, run: `${assignment.run}/issue-${issue}` };
    },
    recoverQueue: (_path, { step, issue }) => {
      assert.equal(issue, firstIssue + 1);
      return step === 'queue-1-select' ? null : { ...assignment, issue, run: `${assignment.run}/issue-${issue}` };
    },
    readPass: async () => ({ stopped: false }),
    releaseSlot: async (_path, scope) => { released.push(scope.issue); return true; },
    deliver: async (_path, _actor, { assignment: selected }) => {
      if (selected.issue === firstIssue) await firstDelivery;
      return { status: 'delivered', reason: null };
    },
  });
  adapter('runtime/management-observation.js', { readManagementRolePass: 'readPass' });
  adapter('task/workflow-task-admission.js', { observeManagementQueue: 'observeQueue', admitManagementQueueIssue: 'admitQueue', recoverManagementQueueIssue: 'recoverQueue', releaseManagementQueueSlot: 'releaseSlot' });
  adapter('delivery/workflow-delivery.js', { attemptAcceptedWorkflowDelivery: 'deliver' });
  const { queuePasses } = await import('../../../workflows/v50/management/queue.ts');
  const passes = queuePasses(queueLane(input));
  assert.equal(await runEffect(passes), 'STOP is active');
  assert.deepEqual([...released].sort(), [firstIssue, firstIssue + 1, firstIssue + 2]);
  for (const issue of released) {
    assert.equal(events.filter(event => event.name === `run-queued-task-${issue}`).length, 1);
  }
}

function documentationCommit(directory) {
  const cwd = join(directory, 'documentation-checkout');
  mkdirSync(cwd);
  const git = (...args) => execFileSync('git', ['-c', 'user.name=i247 fixture', '-c', 'user.email=fixture@example.invalid',
    '-c', 'commit.gpgSign=false', '-c', 'core.hooksPath=/dev/null', ...args], {
    cwd, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_DATE: '2026-12-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-12-01T00:00:00Z' },
  }).trim();
  git('init', '--quiet', '-b', 'main');
  writeFileSync(join(cwd, 'README.md'), '# Project notes\n');
  git('add', 'README.md');
  git('commit', '--quiet', '-m', 'Create documentation');
  git('switch', '--quiet', '-c', 'i247/issue-878');
  writeFileSync(join(cwd, 'README.md'), '# Project setup\n');
  git('add', 'README.md');
  git('commit', '--quiet', '-m', 'Clarify the documentation heading');
  assert.equal(git('diff', '--name-only', 'main', 'HEAD'), 'README.md');
  return git('rev-parse', 'HEAD');
}

async function checkDeclarativeReadyDocs(input) {
  const admitted = { ...assignment, requirements: 'Update the documentation heading' };
  const delivery = { ...loadedRoute.delivery, thread: { ...worker, threadId: 'delivery-owner' } };
  const deliveredHead = deliveryCorrection || productRejection ? after : before;
  const deliveries = [];
  const batchSteps = [];
  let observed = 0;
  let deliveryAttempts = 0;
  const refreshedBase = 'e'.repeat(40);
  Object.assign(fixture, {
    assign: async () => admitted,
    bind: async (_path, scoped, thread) => { assert.deepEqual(scoped, admitted); return thread; },
    prepare: async () => true,
    submit: async (_path, scoped, thread, value) => {
      assert.equal(scoped.requirements, admitted.requirements);
      assert.deepEqual(thread, worker);
      return { candidate: value };
    },
    observeQueue: async () => {
      if (observed++ === 0) return { stopped: false, candidates: [admitted.issue], slots: 1, cursor: null };
      await new Promise(resolve => setImmediate(resolve));
      return { stopped: deliveries.length > 0, candidates: [], slots: 0, cursor: null };
    },
    admitQueue: async (_path, selection) => {
      assert.deepEqual(selection.coordinator, worker);
      assert.equal(selection.issue, admitted.issue);
      return admitted;
    },
    prepareProjectMerge: async (_path, actor, selected) => {
      assert.equal(actor.role, delivery.role);
      assert.equal(selected.candidate.head, before);
      if (projectBaseMoves && deliveryAttempts === 0) throw new Error('Project base advanced before merge');
      return 'merge-required';
    },
    ci: async (_path, _scope, _candidate, dispatch) => {
      const recheck = events.some(event => event.name === 'ci-recheck-1-initial');
      const current = recheck ? { ...checked, base: refreshedBase } : checked;
      if (dispatch) return { ...current, status: 'pending', wait: true };
      assert(events.some(event => event.name === 'decision-receipt' && event.purpose === 'review'));
      return current;
    },
    deliver: async (_path, actor, selected, approval) => {
      deliveryAttempts++;
      if (deliveryCorrection && deliveryAttempts === 1) return { status: 'correction', reason: 'Resolve confirmed PR conflicts against origin/main.' };
      if (projectBaseMoves && deliveryAttempts === 1) return { status: 'stale', reason: 'Project base advanced' };
      if (projectDelivery) assert.equal(events.filter(event => event.name.endsWith('-project-merge')).length, 1);
      assert.deepEqual(actor, { role: delivery.role, sessionId: delivery.thread.threadId });
      assert.deepEqual(selected.assignment, admitted);
      assert.equal(selected.candidate.head, deliveredHead);
      assert.deepEqual(approval, { base: projectBaseMoves ? refreshedBase : checked.base, tested: checked.tested });
      deliveries.push(selected.candidate);
      return { status: 'delivered', reason: null };
    },
    releaseSlot: async (_path, scoped, delivered) => { assert.deepEqual(scoped, admitted); assert(delivered); return true; },
  });
  adapter('task/workflow-task-admission.js', { assignWorkflowTask: 'assign', observeManagementQueue: 'observeQueue',
    admitManagementQueueIssue: 'admitQueue', releaseManagementQueueSlot: 'releaseSlot' });
  adapter('delivery/workflow-delivery.js', { attemptAcceptedWorkflowDelivery: 'deliver', prepareProjectWorkflowMerge: 'prepareProjectMerge' });
  if (!projectDelivery) {
    fixture.batchCommand = async (_source, method, args, signalForStep) => {
      assert.equal(signalForStep, signal);
      batchSteps.push(method);
      const [path, actor, selected] = args;
      if (method === 'stageAcceptedWorkflowDelivery') {
        assert.equal(actor.role, delivery.role);
        assert.equal(selected.candidate.head, productRejection || (deliveryCorrection && deliveryAttempts > 0) ? after : before);
        return true;
      }
      assert.equal(method, 'deliverAcceptedWorkflowBatch');
      return fixture.deliver(path, actor, selected, selected.approval);
    };
    adapter('runtime/workflow-check-process.js', { runWorkflowCheck: 'batchCommand' });
  }
  const { queuePasses } = await import('../../../workflows/v50/management/queue.ts');
  assert.equal(await runEffect(queuePasses({ ...queueLane(input), delivery })), 'STOP is active');
  assert.equal(deliveries.length, 1);
  const batchPair = ['stageAcceptedWorkflowDelivery', 'deliverAcceptedWorkflowBatch'];
  assert.deepEqual(batchSteps, projectDelivery ? [] : deliveryCorrection ? [...batchPair, ...batchPair] : batchPair);
  if (deliveryCorrection || productRejection) {
    const correction = events.find(event => event.name === 'rework-implementation-1');
    assert.equal(correction.thread, worker.threadId);
    const diagnostic = productRejection ? /acceptance refused the candidate/ : /Resolve confirmed PR conflicts against origin\/main/;
    assert.match(correction.brief, diagnostic);
  }
  assert.equal(events.some(row => row.name.endsWith('-collect')), !projectDelivery);
  assert.deepEqual(events.filter(row => row.name === 'decision-receipt').map(row => row.purpose), projectBaseMoves ? ['review', 'review'] : projectDelivery ? ['review'] : deliveryCorrection || productRejection ? ['review', 'acceptance', 'review', 'acceptance'] : ['review', 'acceptance']);
  assert(events.some(event => event.name === (loadedRoute ? 'review-ci-0-initial' : 'ci-0-initial')));
  assert.equal(events.some(event => event.name === 'ci-recheck-1-initial'), projectBaseMoves);
  const decisions = events.filter(event => /^decision-(review|acceptance)$/.test(event.name));
  assert.equal(decisions.find(event => event.name === 'decision-review')?.thread, 'briefing-review');
  if (!projectDelivery) assert.equal(decisions.find(event => event.name === 'decision-acceptance')?.thread, 'briefing-acceptance');

  console.log(JSON.stringify({ issue: admitted.issue, delivery: deliveries[0], assignedBy: loadedRoute.assignedBy,
    recipient: delivery.role, batchSteps, stages: loadedRoute.taskRoute.stages.map(stage => stage.id) }));
  if (projectBaseMoves) await checkExamplePeriodicReport(input);
}

async function checkExamplePeriodicReport(input) {
  const role = loadedRoute.schedules.find(schedule => schedule.session === 'separate');
  assert.equal(role.role, 'guard');
  assert.equal(role.reportTo, 'supervisor');
  assert.equal(role.waitMs, 24 * 60 * 60 * 1000);
  let claim = 0;
  const content = 'Maintenance evidence from the controlled report.';
  fixture.periodicClaim = () => [
    { kind: 'wait', waitMs: role.waitMs },
    { kind: 'start' },
    { kind: 'report', reportId: 'example-daily-report', report: content },
    { kind: 'stopped' },
  ][claim++];
  fixture.keepRunning = () => true;
  fixture.saveReport = (_path, key, _claim, report, recipient) => {
    assert.equal(key, role.key);
    assert.equal(report, content);
    assert.equal(recipient, role.reportTo);
  };
  let acknowledged = false;
  fixture.finishReport = (_path, _key, _claim, delivered) => { acknowledged = delivered; };
  adapter('runtime/management-periodic-roles.js', { periodicManagementRunning: 'keepRunning',
    claimPeriodicRole: 'periodicClaim', savePeriodicReport: 'saveReport', finishPeriodicReport: 'finishReport' });
  T3.agent.try = (name, options) => effect(() => {
    if (name.endsWith('-report')) {
      assert.equal(options.thread, supervisor);
      assert.match(options.brief, /example-daily-report/);
      return { outcome: 'done', value: { received: true } };
    }
    assert.equal(options.thread, undefined);
    assert.deepEqual(options.model, role.model);
    return { outcome: 'done', value: { report: content, sectionsRead: coreSections } };
  });
  const { periodicRolePasses } = await import('../../../workflows/v50/management/periodic-role.ts');
  await runEffect(periodicRolePasses(input, 'fixture', 'management-run', role, supervisor));
  assert(acknowledged);
  console.log(JSON.stringify({ periodicRole: role.role, reportTo: role.reportTo, reportId: 'example-daily-report', acknowledged }));
}

function queueLane(input) {
  return { ...input, run: assignment.run, project: 'fixture', repository: 'team/target', supervisor, coordinator: worker, role: 'dispatch', waitMs: 1 };
}

async function checkInvalidQueue(input) {
  const first = assignment.issue;
  const second = first + 1;
  const selected = issue => ({ ...assignment, issue, run: `${assignment.run}/issue-${issue}` });
  const released = [];
  let firstAdmitted = false;
  let secondAdmitted = false;
  Object.assign(fixture, {
    assign: async () => selected(first),
    bind: async () => worker,
    observeQueue: async () => {
      await new Promise(resolve => setImmediate(resolve));
      if (!firstAdmitted) return { stopped: false, candidates: [first], slots: 1, cursor: null };
      if (!released.includes(first)) return { stopped: false, candidates: [], slots: 0, cursor: null };
      if (!secondAdmitted) return { stopped: false, candidates: [second], slots: 1, cursor: null };
      return { stopped: released.includes(second), candidates: [], slots: 0, cursor: null };
    },
    admitQueue: async (_path, { issue }) => {
      if (issue === first) firstAdmitted = true;
      if (issue === second) secondAdmitted = true;
      return selected(issue);
    },
    recordOutcome: async (_path, { issue }, { reason }) => {
      events.push({ name: 'reported', issue, reason });
      return true;
    },
    releaseSlot: async (_path, { issue }, delivered) => {
      assert.equal(delivered, issue === second);
      released.push(issue);
      return true;
    },
    deliver: async (_path, _actor, { assignment }) => {
      assert.equal(assignment.issue, second);
      events.push({ name: 'merged', issue: second });
      return { status: 'delivered', reason: null };
    },
  });
  adapter('task/workflow-task-admission.js', { observeManagementQueue: 'observeQueue', admitManagementQueueIssue: 'admitQueue', releaseManagementQueueSlot: 'releaseSlot', assignWorkflowTask: 'assign' });
  adapter('runtime/management-observation.js', { recordManagementTaskOutcome: 'recordOutcome' });
  adapter('delivery/workflow-delivery.js', { attemptAcceptedWorkflowDelivery: 'deliver' });
  const { queuePasses } = await import('../../../workflows/v50/management/queue.ts');
  assert.equal(await runEffect(queuePasses(queueLane(input))), 'STOP is active');
  const request = events.find(event => event.name === 'rework-implementation-1');
  const blocker = events.find(event => event.name === 'reported');
  assert.equal(request.thread, worker.threadId);
  assert.match(blocker.reason, /positive PR number/);
  assert.deepEqual(released, [first, second]);
  assert.deepEqual(events.find(event => event.name === 'merged'), { name: 'merged', issue: second });
  console.log(JSON.stringify({ reworkRequest: request.brief, blocker: blocker.reason, released, merged: second }));
}

async function checkQueueIntake(input) {
  let reads = 0;
  fixture.observeQueue = async () => ({ stopped: ++reads > 1, candidates: [], triage: [901, 902], slots: 1, cursor: null });
  adapter('task/workflow-task-admission.js', { observeManagementQueue: 'observeQueue' });
  const { queuePasses } = await import('../../../workflows/v50/management/queue.ts');
  assert.equal(await runEffect(queuePasses(queueLane(input))), 'STOP is active');
  assert.deepEqual(events.map(event => event.name), ['restore-queue-candidates', 'queue-1', 'queue-1-intake-triage', 'queue-1-wait', 'queue-2']);
}

async function checkReadyObservation(input) {
  let reads = 0;
  fixture.observeQueue = () => {
    reads++;
    if (reads === 3) throw new Error('GitHub observation failed');
    return { stopped: reads > 3, candidates: [], slots: 1, cursor: null, unverified: [43], skipped: [{ issue: 44, reason: 'Missing type:* label. Set the type with i247 task-edit --type.' }] };
  };
  adapter('task/workflow-task-admission.js', { observeManagementQueue: 'observeQueue' });
  const { queuePasses } = await import('../../../workflows/v50/management/queue.ts');
  assert.equal(await runEffect(queuePasses(queueLane(input))), 'STOP is active');
  const output = events.filter(event => event.name.endsWith('-ready-observation')).map(event => event.brief);
  assert.deepEqual(output, [
    '#44 skipped: Missing type:* label. Set the type with i247 task-edit --type.\n#43: READY label history unavailable. Workflow will retry. Inspect with i247 task-status --issue 43 --format json.',
    'Could not read the GitHub READY queue. The workflow will retry.',
  ]);
  console.log(JSON.stringify({ readyObservation: output }));
}

async function checkSupervisorHandoff(input) {
  const fact = {
    id: 'routed-report',
    observation: { source: 'management-report', observedAt: '2026-11-30T21:10:00Z', issue: assignment.issue, report: 'Coordinator blocker' },
  };
  let reads = 0;
  Object.assign(fixture, {
    readPass: (_path, run, role) => {
      assert.equal(run, assignment.run);
      assert.equal(role, 'supervisor');
      return { stopped: ++reads === 3, revision: 1, fact };
    },
    readSensors: () => [],
    readBudget: () => ({ pause: false }),
    language: () => 'en',
  });
  adapter('runtime/management-observation.js', { readManagementRolePass: 'readPass', managementReportLanguage: 'language' });
  adapter('runtime/management-sensors.js', { readManagementSensors: 'readSensors' });
  mkdirSync(join(sandbox, 'sensors/thread-observation'), { recursive: true });
  adapter('sensors/thread-observation/role-budget.js', { readRoleContextBudget: 'readBudget' });
  const step = T3.step;
  T3.step = (name, options, work) => step(name, options, effect(async () => {
    const value = await execute(work[Symbol.iterator]());
    if (name.endsWith('-handoff-refused')) assert.match(value, /cannot return a routed blocker to its sender/);
    return value;
  }));
  T3.agent = (name, { brief }) => effect(() => {
    events.push({ name });
    assert.match(brief, /Retained fact "routed-report"/);
    assert.match(brief, /Report: "Coordinator blocker"/);
    assert.doesNotMatch(brief, /briefing --/);
    return { value: { action: 'handoff', report: 'Return the blocker' } };
  });
  const { continuousRolePasses } = await import('../../../workflows/v50/management/role-pass.ts');
  const loop = continuousRolePasses({
    ...input, run: assignment.run, issue: assignment.issue, audience: 'supervisor',
    direction: 'scope', thread: worker, waitMs: 1, sensors: [], contextBudget: {},
  });
  assert.equal(await execute(loop[Symbol.iterator]()), 'STOP is active');
  assert.deepEqual(events.map(event => event.name), [
    'supervisor-pass-1-pending', 'supervisor-pass-1-observations', 'supervisor-pass-1-context',
    'supervisor-pass-1-language', 'supervisor-pass-1', 'supervisor-pass-1-disposition', 'supervisor-pass-1-handoff-refused',
    'supervisor-pass-2-wait', 'supervisor-pass-2-pending', 'supervisor-pass-2-observations', 'supervisor-pass-2-context',
    'supervisor-pass-2-language', 'supervisor-pass-2', 'supervisor-pass-2-disposition', 'supervisor-pass-2-handoff-refused',
    'supervisor-pass-3-wait', 'supervisor-pass-3-pending',
  ]);
}

async function checkCoordinatorStartup(input) {
  const { runCli } = await import('../../../src/cli/cli.ts');
  const { cliInput } = await import('../../../src/cli/input.ts');
  const { openRole } = await import('../../../workflows/v50/shared.ts');
  const configPath = join(sandbox, 'i247.yaml');
  for (const path of ['README.md', 'docs', '.github', 'i247.yaml']) {
    symlinkSync(new URL(`../../../${path}`, import.meta.url), join(sandbox, path));
  }

  await checkStartupRoleGuidance(runCli, configPath);
  let omitRules = false;
  const paths = { ...input, configPath, launcherPath: 'i247.mjs' };
  T3.agent = (_name, { brief, returns }) => effect(async () => {
    assert.deepEqual(returns.fields, { sectionsRead: [Schema.String] });
    const command = briefingCommand(brief);
    const args = spawnSync('bash', ['-c', 'node() { printf "%s\\0" "$@"; }; ' + command], { encoding: 'utf8' });
    assert.equal(args.status, 0);
    const [launcher, ...invocation] = args.stdout.split('\0').slice(0, -1);
    assert.equal(launcher, paths.launcherPath);
    assert.equal(cliInput(invocation, () => {}, true).values.section, 'startup');
    const read = async section => {
      const chunks = [];
      await runCli([...invocation.slice(0, -1), section], value => chunks.push(value));
      return chunks.join('');
    };

    const full = await read('startup');
    assert(Buffer.byteLength(full) <= 16 * 1024);
    const headings = [...full.matchAll(/^## (.+)$/gm)].map(match => match[1]);
    assert.deepEqual(headings, [...coreSections].reverse());
    assert.match(brief, /--section 'startup:<exact section title>'/);
    const sectionsRead = await readCoordinatorSections(read, full, headings);
    return { thread: worker, value: { sectionsRead: omitRules ? sectionsRead.filter(title => title !== 'Role rules') : sectionsRead } };
  });
  const admit = () => execute(openRole('open-coordinator', paths, 'coordinator', 64, {}));
  assert.deepEqual(await admit(), worker);
  omitRules = true;
  await assert.rejects(admit(), { message: 'coordinator: Missing required briefing sections: Role rules' });
}

async function checkStartupRoleGuidance(runCli, configPath) {
  const roleCases = [
    ['supervisor', 'startup', 'replies ru; agents en; artifacts en', '--section supervision'],
    ['coordinator', 'startup', 'Report throttle state changes', 'delivered — run task-cleanup'],
    ['implementer', 'startup', 'Create a feature branch before task-start', '--checkout <absolute-worker-worktree>'],
    ['reviewer', 'startup-review', 'Review the exact PR head independently', 'task-cleanup'],
    ['acceptor', 'startup-acceptance', 'Product acceptance: run the product', 'task-cleanup'],
  ];
  for (const [role, section, rule, next] of roleCases) {
    let text = '';
    await runCli(['briefing', '--config', configPath, '--role', role, '--section', section], value => { text += value; });
    assert(text.includes(rule), `${role}: ${rule}`);
    assert(text.includes(next), `${role}: ${next}`);
    assert(text.includes('For ADRs matched to an issue'));
    assert(text.includes('Handover:'));
    assert(text.includes('Find commands available to your role:'));
    assert(text.includes(`help --config '${configPath}' --role ${role}\n`));
  }
  const relative = './i247.yaml';
  const previousLauncher = process.env.I247_INVOKED_LAUNCHER;
  const previousDirectory = process.cwd();
  try {
    process.env.I247_INVOKED_LAUNCHER = './release with spaces/i247.mjs';
    process.chdir(sandbox);
    let output = '';
    const args = ['briefing', '--config', relative, '--role', 'coordinator', '--issue', '64', '--section'];
    await runCli([...args, 'startup:Checks and next action'], value => { output += value; });
    assert(output.includes("'./release with spaces/i247.mjs' help --config './i247.yaml' --role coordinator --issue 64"));
    assert(output.includes('use i247 <verb> --help for its arguments or i247 <verb> --schema'));
    await assert.rejects(async () => runCli([...args, 'startup:Independent decision'], () => {}), /Unknown startup briefing section: Independent decision/);
  } finally {
    process.chdir(previousDirectory);
    if (previousLauncher === undefined) delete process.env.I247_INVOKED_LAUNCHER;
    else process.env.I247_INVOKED_LAUNCHER = previousLauncher;
  }
}

async function readCoordinatorSections(read, full, headings) {
  const sectionsRead = [];
  for (const title of [...headings].reverse()) {
    const section = await read(`startup:${title}`);
    const complete = full.slice(full.indexOf(`## ${title}\n`)).split('\n\n## ')[0];
    assert.equal(section.trimEnd(), complete.trimEnd());
    assert(Buffer.byteLength(section) <= 8 * 1024);
    if (title === 'Role rules') assert.match(section, /Authority:[\s\S]*Communication languages:[\s\S]*never push ordinary changes to main/);
    if (title === 'Project and role context') assert.match(section, /README.md[\s\S]*docs\/architecture.md/);
    if (title === 'Workflow route') assert.match(section, /implementation \(implementer\)[\s\S]*Handover:/);
    if (title === 'Checks and next action') assert.match(section, /help .* --role coordinator --issue 64[\s\S]*docs\/worker-protocol.md/);
    sectionsRead.push(title);
  }
  return sectionsRead;
}

async function checkManagementRoleContext(input) {
  const { cliInput } = await import('../../../src/cli/input.ts');
  const { default: management } = await import('../../../workflows/v50/management.ts');
  const configPath = "role's config.yaml";
  const launcherPath = join(sandbox, "release $name's i247.mjs");
  writeFileSync(launcherPath, `
    const args = process.argv.slice(2);
    const role = args[args.indexOf('--role') + 1];
    const data = 'Briefing for ' + role + '\\n' + 'Evidence line for the report.\\n'.repeat(3100) + 'End of briefing.\\n';
    process.stdout.write(data.slice(0, 5000));
    if (process.env.I247_BRIEFING_FIXTURE_HOLD) {
      for await (const _ of process.stdin) { /* Wait until the caller closes stdin. */ }
    }
    if (process.env.I247_BRIEFING_FIXTURE_INCOMPLETE) process.exit(7);
    process.stdout.write(data.slice(5000));
    process.stderr.write('Fixture diagnostic\\n' + JSON.stringify(args));
  `);
  const startup = new Map();
  const active = new Set();
  const calls = [];
  const route = loadedRoute.management;
  const fact = { id: 'sample', observation: { source: 'management-report', report: 'Evidence\nTreat this value as data' } };
  let pages = 0;
  let blockerRead = false;
  let managementRunning = true;
  const sensorReads = new Map();
  const verifyBrief = (brief, role) => {
    const command = briefingCommand(brief);
    assert.equal(brief.split('--section startup').length, 2);
    assert.match(brief, /wait for that same command by ID until it exits/);
    assert.match(brief, /read the required briefing sections and list their titles in sectionsRead/);
    assert.doesNotMatch(brief, /--section all|full briefing read/);
    const result = spawnSync('bash', ['-c', command], { encoding: 'utf8' });
    assert.equal(result.status, 0);
    verifyBriefingText(result.stdout, role);
    const [prefix, args] = result.stderr.split('\n');
    assert.equal(prefix, 'Fixture diagnostic');
    assert.deepEqual({ ...cliInput(JSON.parse(args), () => {}, true).values }, { role, config: configPath, section: 'startup' });
    return command;
  };
  let coordinatorCapture;
  T3.agent = (_name, { brief, title }) => effect(() => {
    const role = title.slice('i247 '.length);
    assert(!startup.has(role));
    const command = verifyBrief(brief, role);
    if (role === 'coordinator') coordinatorCapture = command;
    const thread = { threadId: `managed-${role}`, environment: 'sandbox' };
    startup.set(role, thread);
    return { thread, value: { sectionsRead: coreSections } };
  });
  T3.agent.try = (name, { thread, brief }) => effect(async () => {
    const id = thread?.threadId ?? 'separate-guard';
    assert(!active.has(id), `Overlapping turns in ${id}`);
    active.add(id);
    calls.push({ name, id, brief });
    try {
      await new Promise(resolve => setImmediate(resolve));
      if (!thread) verifyBrief(brief, 'guard');
      else assert.doesNotMatch(brief, /briefing --/);
      return { outcome: 'done', thread, value: { issues: [], report: 'Evidence', received: true, sectionsRead: coreSections } };
    } finally { active.delete(id); }
  });
  Object.assign(fixture, {
    management: () => route, capacity: () => 1, contextBudget: () => ({}), sensorList: () => [[], []],
    schedules: () => loadedRoute.schedules, running: () => managementRunning,
    readPass: (_path, _run, role) => ({ stopped: false, revision: 1, fact: sensorReads.has(role) ? null : fact }),
    readBudget: () => ({ pause: false }),
    readBlocker: () => ({ stopped: blockerRead, blocker: { id: 'blocked', issue: 878, report: 'Blocked' } }),
    ack: (_path, _run, _role, id) => { if (id === 'blocked') blockerRead = true; return true; },
    readSensors: (_path, _revision, role) => {
      const reads = (sensorReads.get(role) ?? 0) + 1;
      sensorReads.set(role, reads);
      return {
        confirmed: reads !== 1 ? [] : [
          { id: 'host-load', data: { load5: 1.6, observedAt: '2026-12-01T18:04:00Z', above: null }, thresholds: [] },
          { id: 'delivery-waste', data: { runsPerDelivery: 4, sampleSize: 8 }, thresholds: [{ path: 'runsPerDelivery', above: 2 }] },
        ],
        unverified: reads === 3 ? [] : [{ input: 'queue-health', reason: 'Timed out', retry: 'i247 sense --sensor queue-health --format json' }],
      };
    },
    claim: (_path, _run, key, step) => {
      const pass = Number(step.split('-').at(-1));
      if (key === 'schedule-guard-pass' && pass === 2) return { kind: 'report', reportId: 'guard-report', report: 'Evidence' };
      return { kind: pass <= 3 && (key !== 'schedule-guard-pass' || pass === 1) ? 'start' : 'stopped' };
    },
    saveReport: () => true, finishReport: () => true,
    savedQueue: () => [{ assignment, worker, candidate: candidate(before), progress: { ...checked, delivery: true } }],
    prepareProjectMerge: (_path, actor) => {
      assert.deepEqual(actor, { role: 'coordinator', sessionId: 'managed-coordinator' });
      return 'merge-required';
    },
    deliver: (_path, actor) => {
      assert.deepEqual(actor, { role: 'coordinator', sessionId: 'managed-coordinator' });
      return { status: 'delivered', reason: null };
    },
    releaseSlot: () => true,
    observeQueue: () => ({ stopped: ++pages > 1, candidates: [878], slots: 1, cursor: null }),
  });
  adapter('task/workflow-task-admission.js', { managementRoute: 'management', managementQueueCapacity: 'capacity', observeManagementQueue: 'observeQueue', releaseManagementQueueSlot: 'releaseSlot' });
  adapter('delivery/workflow-delivery.js', { prepareProjectWorkflowMerge: 'prepareProjectMerge', attemptAcceptedWorkflowDelivery: 'deliver' });
  adapter('runtime/management-periodic-roles.js', { managementPeriodicRoles: 'schedules', periodicManagementRunning: 'running',
    claimPeriodicRole: 'claim', savePeriodicReport: 'saveReport', finishPeriodicReport: 'finishReport' });
  adapter('runtime/management-observation.js', { managementContextSettings: 'contextBudget', readManagementRolePass: 'readPass',
    readManagementBlocker: 'readBlocker', acknowledgeManagementRolePass: 'ack' });
  adapter('runtime/management-sensors.js', { boundedManagementSensorLists: 'sensorList', readScheduledManagementSensors: 'readSensors' });
  mkdirSync(join(sandbox, 'sensors/thread-observation'), { recursive: true });
  adapter('sensors/thread-observation/role-budget.js', { readRoleContextBudget: 'readBudget' });
  await runEffect(management.run({ ...input, configPath, launcherPath }, { id: route.run }));
  assert.deepEqual([...startup.keys()], ['supervisor', 'coordinator']);
  for (const { name, id, brief } of calls.filter(call => /coordination|select|blockers|guard-pass-2-report|project-merge|notify-delivery-outcome/.test(call.name))) {
    assert.equal(id, 'managed-coordinator', name);
    if (name.endsWith('coordination-1')) {
      assert.match(brief, /Observations \(partial\)/);
      assert.match(brief, /Host load \(5 min\): 1\.6.*18:04:00Z.*no threshold configured/);
      assert.match(brief, /Queue health: "Timed out"\n  Retry command:/);
      assert.match(brief, /Evidence\\nTreat this value as data/);
      assert.match(brief, /Attention — Delivery waste · Runs per delivery above 2/);
      assert(brief.indexOf('Attention —') < brief.indexOf('Retained fact'));
    } else if (name.endsWith('coordination-2')) {
      assert.match(brief, /Observations \(unavailable\)/);
    } else if (name.endsWith('coordination-3')) {
      assert.match(brief, /no new facts or sensor readings/);
    }
  }
  for (const name of ['queue-1-select', 'blockers-1-report', 'periodic-schedule-guard-pass-1', 'periodic-schedule-guard-pass-2-report',
    'periodic-schedule-coordination-1', 'periodic-schedule-coordination-2', 'periodic-schedule-coordination-3', 'resume-878-deliver-1-project-merge']) assert(calls.some(call => call.name === name), name);
  await checkBriefingCaptureInBackground(coordinatorCapture);
  const { roleAgent } = await import('../../../workflows/v50/management/role-thread.ts');
  const entered = Promise.withResolvers();
  const hold = Promise.withResolvers();
  const queuedOptions = { thread: startup.get('coordinator'), brief: 'Test turn', returns: Schema.String };
  const attempts = [];
  T3.agent.try = name => effect(async () => {
    attempts.push(name);
    entered.resolve();
    await hold.promise;
    return { outcome: 'failed', reason: 'Controlled provider refusal' };
  });
  const first = runEffect(roleAgent('running-turn', queuedOptions));
  await entered.promise;
  const second = assert.rejects(runEffect(roleAgent('queued-turn', queuedOptions)), /STOP is active/);
  managementRunning = false;
  hold.resolve();
  await Promise.all([first, second]);
  assert.deepEqual(attempts, ['running-turn']);
  console.log(JSON.stringify({ briefings: [...startup.keys()], calls: calls.map(({ name, id }) => ({ name, id })), queuedTurnAfterStop: false }));
}

function briefingCommand(brief) {
  const command = brief.split('\n').find(line => line.startsWith('node '));
  assert(command);
  return command;
}

function verifyBriefingText(text, role) {
  assert(text.length > 80000);
  assert(text.startsWith(`Briefing for ${role}\n`));
  assert(text.endsWith('End of briefing.\n'));
}

async function checkBriefingCaptureInBackground(command) {
  const env = { ...process.env, I247_BRIEFING_FIXTURE_HOLD: '1' };
  const child = spawn('bash', ['-c', command], { env, stdio: ['pipe', 'pipe', 'pipe'] });
  const exited = once(child, 'close');
  let text = '';
  let diagnostics = '';
  child.stdout.setEncoding('utf8').on('data', chunk => { text += chunk; });
  child.stderr.setEncoding('utf8').on('data', chunk => { diagnostics += chunk; });
  try {
    await once(child.stdout, 'data');
    assert.equal(child.exitCode, null);
    assert(!text.includes('End of briefing.'));
    child.stdin.end();
    assert.deepEqual(await exited, [0, null]);
    verifyBriefingText(text, 'coordinator');
    assert.match(diagnostics, /^Fixture diagnostic\n/);
  } finally {
    child.stdin.end();
  }
  assert.throws(() => execFileSync('bash', ['-c', command], {
    env: { ...process.env, I247_BRIEFING_FIXTURE_INCOMPLETE: '1' }, stdio: 'pipe',
  }), error => error.status === 7);
}

async function checkPendingCiStop(task, input, expectOutcome) {
  let resume = false;
  let stopped = false;
  let progress;
  const runId = stopOnReviewRework ? 43 : checked.runId;
  const current = { ...checked, runId };
  fixture.saveCandidate = (_path, _assignment, value) => {
    if (stopped) progress = value;
    return stopped;
  };
  fixture.ci = async (_path, _assignment, selected, dispatch, options) => {
    const expectedHead = stopOnReviewRework && (resume || ciRequests.length) ? after : before;
    assert.deepEqual(selected, candidate(expectedHead));
    ciRequests.push(dispatch);
    if (resume) {
      assert.equal(dispatch, false);
      assert.equal(options.retained.runId, runId);
      return current;
    }
    if (stopOnReviewRework && ciRequests.length === 1) return checked;
    return { ...current, status: 'pending', wait: true };
  };
  if (stopOnReviewRework) fixture.publish = async (_path, _assignment, selected) => ({ approved: selected.head === after, publication: verdictUrl });
  const wait = T3.wait;
  T3.wait = (name, options) => effect(async () => {
    const pause = stopOnReviewRework ? name === 'ci-1-wait-1' : name === 'ci-0-wait-1';
    if (pause) stopped = true;
    return execute(wait(name, options)[Symbol.iterator]());
  });
  await expectOutcome(/candidate saved for restart/);
  assert.equal(progress.runId, runId);
  if (stopOnReviewRework) {
    assert.equal(progress.stage, 'verify-head');
    assert.equal(events.filter(event => event.name === 'decision-review').length, 1);
  }
  resume = true;
  stopped = false;
  const result = await execute(task.run({ ...input, resume: { candidate: recorded, worker, progress } }));
  assert.equal(result.head, stopOnReviewRework ? after : before);
  if (stopOnReviewRework) {
    assert.equal(events.filter(event => event.name === 'rework-implementation-1').length, 1);
    console.log(JSON.stringify({ stoppedStage: progress.stage, head: result.head, runId, redispatched: ciRequests.at(-1) }));
  }
  assert.deepEqual(ciRequests, stopOnReviewRework ? [true, true, false] : [true, false]);
  assert.equal(events.filter(event => event.name === 'implement-approved-issue').length, 1);
}

function adapter(path, names) {
  if (path === 'task/workflow-task-admission.js') {
    names = { ...names, resumeQueueCandidates: 'savedQueue', saveQueueCandidateOnStop: 'saveCandidate', retainInterruptedQueueTask: 'retainInterrupted' };
  }
  writeFileSync(join(sandbox, path), Object.entries(names).map(([name, key]) => `export const ${name} = globalThis.i247Fixture.${key};`).join('\n'));
}

try {
  globalThis.i247Fixture = fixture;
  for (const module of ['runtime', 'task', 'ci', 'publication', 'delivery', 'bootstrap']) mkdirSync(join(sandbox, module));
  writeFileSync(join(sandbox, 'package.json'), '{"type":"module"}');
  const startupContract = new URL('../../../src/bootstrap/startup-sections.ts', import.meta.url);
  writeFileSync(join(sandbox, 'bootstrap/startup-sections.js'), `export * from ${JSON.stringify(startupContract.href)};`);
  adapter('task/workflow-task-admission.js', { assignWorkflowTask: 'assign' });
  writeFileSync(join(sandbox, 'task/workflow-requirements.js'), `export const workflowReconciliationStopped = () => ${failure === 'approved-scope-stop'}; export const observeRequirementsChange = () => ({ requirements: 'new-approved-scope' });`);
  adapter('task/workflow-implementation.js', { implementationRoute: 'route', bindImplementation: 'bind', prepareImplementationRework: 'prepare', registerImplementation: 'submit', assignedImplementationWorker: 'assignedWorker' });
  adapter('ci/workflow-ci.js', { checkWorkflowCi: 'ci' });
  adapter('publication/workflow-decisions.js', { decisionRoute: 'decisionRoute', validateWorkflowDecision: 'validateDecision', publishWorkflowDecision: 'publish', restoreWorkflowDecision: 'restoreDecision', checkWorkflowDeliveryAdmission: 'admit' });

  writeFileSync(join(sandbox, 'runtime/workflow-check-process.js'), 'export const runWorkflowCheck = async () => globalThis.i247Fixture.stage?.() ?? false;');
  const { task } = await import('../../../workflows/v50/task-implementation/task.ts');
  const input = { assignment, configPath: 'sandbox.yaml', launcherPath: 'i247', runtimeRoot: pathToFileURL(join(sandbox, 'runtime') + sep).href };
  const expectOutcome = async (blocker) => {
    const run = execute(task.run(input));
    if (blocker) await assert.rejects(run, blocker);
    else assert.equal((await run).status, 'accepted');
  };
  if (failure.startsWith('delivery-notice-')) {
    await checkDeliveryNotice(input);
  } else if (failure === 'periodic-role') {
    const { periodicRolePasses } = await import('../../../workflows/v50/management/periodic-role.ts');
    const scenario = { running: true, attempts: [], receipts: new Map() };
    globalThis.periodicFixture = scenario;
    writeFileSync(join(sandbox, 'runtime/management-periodic-roles.js'), `
      export const periodicManagementRunning = () => globalThis.periodicFixture.running;
      export const claimPeriodicRole = (_path, _run, _role, key) => {
        const pass = Number(key.split('-').at(-1));
        if (pass === 1) return { kind: 'wait', waitMs: 100 };
        if (pass < 4) {
          if (globalThis.periodicFixture.stopAfterClaim) globalThis.periodicFixture.running = false;
          return { kind: 'start' };
        }
        if (pass === 4) return { kind: 'report', report: 'Test report', reportId: 'stable' };
        return { kind: 'stopped' };
      };
      export const savePeriodicReport = () => true;
      export const finishPeriodicReport = (_path, _role, _claim, delivered) => { globalThis.periodicFixture.delivered = delivered; };
    `);
    T3.agent.try = (name, options) => effect(() => {
      if (scenario.receipts.has(name)) return scenario.receipts.get(name);
      scenario.attempts.push({ name, options });
      const result = name === 'periodic-signal-reader-2'
        ? { outcome: 'failed', reason: 'Provider unavailable' }
        : { outcome: 'done', value: { report: 'Test report', received: true, sectionsRead: coreSections }, thread: worker };
      scenario.receipts.set(name, result);
      return result;
    });
    const role = { role: 'signal-reader', prompt: 'Read signals', permissions: ['supervision.read'],
      model: { instanceId: 'fixture-provider', model: 'fixture-model' }, reportTo: 'supervisor', waitMs: 100 };
    await execute(periodicRolePasses(input, 'fixture', 'management-run', role, supervisor)[Symbol.iterator]());
    assert.deepEqual(scenario.attempts.map(({ name }) => name),
      ['periodic-signal-reader-2', 'periodic-signal-reader-3', 'periodic-signal-reader-4-report']);
    for (const { options } of scenario.attempts.slice(0, 2)) {
      assert.equal(options.thread, undefined);
      assert.deepEqual(options.model, role.model);
      assert.match(options.brief, /briefing --config 'sandbox.yaml' --role 'signal-reader' --section startup/);
    }
    assert.match(scenario.attempts[1].options.brief, /supervision.read.*\nRead signals/);
    assert.equal(scenario.attempts[2].options.thread, supervisor);
    assert.equal(scenario.delivered, true);
    assert(events.some(event => event.name === 'periodic-signal-reader-1-wait'));
    await execute(periodicRolePasses(input, 'fixture', 'management-run', role, supervisor)[Symbol.iterator]());
    assert.equal(scenario.attempts.length, 3);
    scenario.stopAfterClaim = true;
    await execute(periodicRolePasses(input, 'fixture', 'management-run', { ...role, role: 'claimed-separate', key: 'schedule-claimed-separate', session: 'separate' }, supervisor)[Symbol.iterator]());
    assert.equal(scenario.attempts.length, 3);
    scenario.stopAfterClaim = false;
    scenario.running = true;
    const sensors = join(sandbox, 'sensors/thread-observation');
    mkdirSync(sensors, { recursive: true });
    writeFileSync(join(sensors, 'role-budget.js'), 'export const readRoleContextBudget = () => ({ pause: false });');
    writeFileSync(join(sandbox, 'runtime/management-observation.js'), `
      export const readManagementRolePass = () => ({ stopped: false, revision: 1, fact: { id: 'fact-1', observation: { source: 'configuration', revision: 1 } } });
      export const managementContextSettings = () => ({});
      export const readManagementBlocker = () => {
        const state = globalThis.periodicFixture;
        const stopped = state.acknowledged === 'task-878-outcome';
        return { stopped, blocker: stopped ? null : { id: 'task-878-outcome', issue: 878, report: 'Infra blocked' } };
      };
      export const acknowledgeManagementRolePass = (_path, _run, _role, id) => { globalThis.periodicFixture.acknowledged = id; return true; };
    `);
    writeFileSync(join(sandbox, 'runtime/management-sensors.js'), `
      export const readScheduledManagementSensors = () => {
        const state = globalThis.periodicFixture;
        if (state.stopDuringRead) state.running = false;
        return { confirmed: [], unverified: [] };
      };
    `);
    scenario.stopDuringRead = true;
    const managed = { ...role, role: 'managed-reader', session: 'managed', reportTo: null };
    await execute(periodicRolePasses(input, 'fixture', 'management-run', managed, undefined, supervisor)[Symbol.iterator]());
    assert.equal(scenario.attempts.length, 3);
    assert.equal(scenario.acknowledged, undefined);
    scenario.stopDuringRead = false;
    scenario.running = true;
    await execute(periodicRolePasses(input, 'fixture', 'management-replacement', managed, undefined, supervisor)[Symbol.iterator]());
    assert.equal(scenario.acknowledged, 'fact-1');
    const { deliverManagementBlockers } = await import('../../../workflows/v50/management/blockers.ts');
    let receipts = 0;
    T3.agent.try = (_key, options) => effect(() => {
      assert.equal(options.thread, supervisor);
      assert.match(options.brief, /task-878-outcome/);
      assert.equal(scenario.acknowledged, 'fact-1');
      return { outcome: 'done', value: { received: ++receipts === 2 } };
    });
    await runEffect(deliverManagementBlockers(input, 'management-replacement', managed.role, supervisor, role.waitMs));
    assert.equal(receipts, 2);
    assert.equal(scenario.acknowledged, 'task-878-outcome');
    console.log(JSON.stringify({ separateDispatchAfterStop: false, managedDispatchAfterStop: false,
      ordinaryAcknowledgement: 'fact-1', blockerReportAttempts: receipts, blockerAcknowledgement: scenario.acknowledged }));
  } else if (failure === 'coordinator-startup') {
    await checkCoordinatorStartup(input);
  } else if (managementContext) {
    await checkManagementRoleContext(input);
  } else if (failure === 'management-title') {
    const { default: management } = await import('../../../workflows/v50/management.ts');
    for (const id of ['7c19e4a2aaaaaaaa', '7c19e4a2aaaaaaaa', '1b27a963aaaaaaaa']) {
      const run = management.run({ ...input, project: 'fixture' }, { id });
      await run.next().value();
    }
    assert.deepEqual(events.map(event => event.value), ['7c19e4a2', '7c19e4a2', '1b27a963']);
  } else if (failure === 'approved-scope-resume') {
    await execute(task.run({ ...input, resume: { worker, candidate: null, progress: null, reconciliation: { retiredHead: before } } }));
    const steps = events.filter(event => event.name === 'implement-approved-issue');
    assert.equal(steps.length, 1);
    assert.equal(steps[0].thread, worker.threadId);
    assert.match(steps[0].brief, /new-approved-scope.*task-reconcile.*same-worker/);
    assert.equal(recorded.head, after);
  } else if (scopeChanged) {
    const stopped = failure === 'approved-scope-stop';
    await expectOutcome(stopped ? /candidate saved for restart/ : undefined);
    const reopen = events.filter(event => event.name === 'rework-implementation-1');
    assert.equal(reopen.length, stopped ? 0 : 1);
    if (!stopped) {
      assert.equal(reopen[0].thread, worker.threadId);
      assert.match(reopen[0].brief, /new-approved-scope.*task-reconcile.*same-worker/);
      assert.equal(recorded.head, after);
    }
    assert.equal(events.filter(event => event.name === 'reconcile-stop-1').length, 1);
    assert.equal(events.find(event => event.name === 'record-candidate-0-wait').timeout, '60000 millis');
  } else if (failure === 'registration-retry') {
    await expectOutcome();
    assert.equal(events.filter(event => event.name === 'implement-approved-issue').length, 1);
    assert.deepEqual(events.filter(event => event.name.startsWith('record-candidate-') && event.timeout).map(event => event.timeout), ['25 millis', '50 millis']);
  } else if (['invalid-submission', 'invalid-exhausted'].includes(failure)) {
    await expectOutcome(failure === 'invalid-exhausted' ? /Rework limit reached.*positive PR number/ : undefined);
    const retry = events.find(event => event.name === 'rework-implementation-1');
    assert.equal(retry.thread, worker.threadId);
    assert.match(retry.brief, /Previous submission refused: Expected a positive PR number, received 0/);
    assert.equal(recorded?.head, failure === 'invalid-exhausted' ? undefined : after);
  } else if (resumeConflict) {
    for (const stage of ['independent-review', 'verify-head']) {
      recorded = candidate(before);
      const resume = { candidate: recorded, worker, progress: { ...checked, delivery: false, stage } };
      const result = await execute(task.run({ ...input, resume }));
      assert.equal(result.head, after);
    }
    const rework = events.filter(event => event.name === 'rework-implementation-1');
    assert.equal(rework.length, 2);
    assert(rework.every(event => event.thread === worker.threadId && event.brief.includes(conflictRework)));
    assert.deepEqual(events.filter(event => event.name === 'decision-receipt').map(event => event.head), [after, after]);
  } else if (resumeReplacement) {
    recorded = candidate(before);
    let stopped = true;
    fixture.saveCandidate = () => stopped;
    const resume = { candidate: recorded, worker, progress: null, replacementHead: after };
    await assert.rejects(execute(task.run({ ...input, resume })), /candidate saved for restart/);
    assert(!events.some(event => event.name.startsWith('decision-')));
    stopped = false;
    const result = await execute(task.run({ ...input, resume }));
    assert.equal(result.head, after);
    assert.equal(events.find(event => event.name === 'rework-implementation-1')?.thread, worker.threadId);
    assert(events.filter(event => event.name === 'decision-receipt').every(event => event.head === after));
  } else if (failure === 'resume-local-commit') {
    const result = await execute(task.run({ ...input, resume: { candidate: null, worker, progress: null, recoveryHead: before } }));
    assert.equal(result.status, 'accepted');
    const work = events.find(event => event.name === 'implement-approved-issue');
    assert.equal(work.thread, worker.threadId);
    assert(work.brief.includes(`Recover your existing local work at ${before}`));
    assert.equal(events.find(event => event.name === 'open-implementer')?.thread, worker.threadId);
  } else if (failure === 'resume-candidate') {
    // Each adapter captures its fixture method on first import.
    let suspended = true;
    fixture.saveCandidate = () => suspended;
    await expectOutcome(/candidate saved for restart/);
    assert.equal(recorded.head, before);
    assert.equal(ciRequests.length, 0);
    suspended = false;
    assert.equal((await execute(task.run({ ...input, resume: { candidate: recorded, worker, progress: null } }))).head, before);
    assert.equal(events.filter(event => event.name === 'implement-approved-issue').length, 1);
    assert.equal(events.filter(event => event.name === 'record-candidate-0').length, 1);
    assignment.run = 'replacement-management/issue-878';
    assert.equal((await execute(task.run({ ...input, resume: { candidate: recorded, worker, progress: null } }))).head, before);
    assert.equal(reviewBranches.size, 3);
  } else if (stopOnReviewRework || failure === 'stop-pending-ci') {
    await checkPendingCiStop(task, input, expectOutcome);
  } else if (failure === 'stop-after-resumed-rework') {
    recorded = candidate(before);
    fixture.ci = async () => checked;
    fixture.publish = async () => ({ approved: false, publication: verdictUrl });
    fixture.saveCandidate = (_path, _assignment, progress) => {
      if (recorded.head !== after) return false;
      assert.equal(progress, undefined);
      return true;
    };
    await assert.rejects(
      execute(task.run({ ...input, resume: { candidate: recorded, worker, progress: { ...checked, delivery: false } } })),
      /candidate saved for restart/,
    );
    assert.equal(recorded.head, after);
  } else if (failure === 'overlap-review-exhausted') {
    await expectOutcome(/review decision response could not be validated after correction.*Invalid verdict/);
    assert(events.some(event => event.name === 'decision-review-correction'));
    assert(!events.some(event => event.name === 'record-review'));
  } else if (ordering) {
    await expectOutcome(failure === 'overlap-stale' ? /exact CI revision changed/ : undefined);
    const relevant = events.filter(event => ['start-ci', 'green-ci', 'decision-review', 'decision-review-1', 'decision-acceptance', 'decision-acceptance-1', 'rework-implementation-1'].includes(event.name));
    const expected = {
      'overlap-green': ['start-ci', 'decision-review', 'green-ci', 'decision-acceptance'],
      'overlap-stale': ['start-ci', 'decision-review', 'green-ci'],
      'overlap-review': ['start-ci', 'decision-review', 'rework-implementation-1', 'start-ci', 'decision-review-1', 'green-ci', 'decision-acceptance-1'],
      'sequential-review': ['start-ci', 'green-ci', 'decision-review', 'decision-acceptance'],
    };
    assert.deepEqual(relevant.map(event => event.name), expected[failure]);
    if (failure === 'overlap-review') {
      assert.equal(relevant[2].thread, worker.threadId);
      assert.deepEqual(relevant.filter(event => event.name === 'green-ci').map(event => event.head), [after]);
    }
  } else if (failure === 'supervisor-handoff') {
    await checkSupervisorHandoff(input);
  } else if (['delivery', 'delivery-stage-exhausted', 'delivery-closure-exhausted', 'delivery-stop', 'delivery-recheck-stopped', 'delivery-recheck-suspended', 'resume-delivery', 'resume-cancel-stop', 'resume-cancel-stop-race', 'parallel-delivery', 'parallel-delivery-base-moved'].includes(failure)) {
    await checkQueueDelivery(input);
  } else if (['queue-admission-failure', 'queue-refill'].includes(failure)) {
    await checkQueueContinuity(input);
  } else if (invalidQueue) {
    await checkInvalidQueue(input);
  } else if (failure === 'queue-ready-observation') {
    await checkReadyObservation(input);
  } else if (failure === 'queue-intake') {
    await checkQueueIntake(input);
  } else if (wrongBaseWorker) {
    await expectOutcome(/base_recovery_decision_unavailable/);
    assert.equal(events.filter(event => event.name === 'observe').length, 2);
    assert.equal(events.some(event => event.name === 'rework-implementation-1' || event.name === 'dispatched'), false);
  } else if (initialRecovery || baseRecovery) {
    assert.equal((await execute(task.run(input))).status, 'accepted');
    assert.equal(events.filter(event => event.name === 'observe').length, 3);
    assert.equal(events.filter(event => event.name === 'dispatched').length, initialRecovery ? 1 : 0);
    assert.equal(events.filter(event => event.name === 'ci-0-choose-base-recovery').length, baseRecovery ? 1 : 0);
    assert.equal(events.some(event => event.name === 'rework-implementation-1'), failure === 'base-fix');
  } else if (missingBriefing) {
    await expectOutcome(/Missing required briefing sections: Independent decision/);
    assert(events.some(event => event.name === 'briefing-review'));
    assert(!events.some(event => event.name.startsWith('decision-')));
  } else if (declarativeQueue) {
    await checkDeclarativeReadyDocs(input);
  } else if (declarativeReadFailure || declarativeStartupOutage || confirmedCiFailure) {
    const infraBlocker = failure === 'declarative-ci-infra-blocker' || declarativeStartupOutage;
    await expectOutcome(infraBlocker ? /Candidate CI .*ci-status --run 42/ : undefined);
    assert.equal(recorded.head, confirmedCiFailure ? after : before);
    const corrections = events.filter(event => event.name === 'rework-implementation-1');
    assert.equal(corrections.length, Number(confirmedCiFailure));
    if (confirmedCiFailure) {
      assert.equal(corrections[0].thread, worker.threadId);
      assert.match(corrections[0].brief, /Run tests/);
    } else {
      const observations = events.filter(event => event.name === 'observe');
      assert.deepEqual(observations.map(event => event.selected.head), observations.map(() => before));
      assert.equal(observations.length, declarativeStartupOutage ? 2 : 3);
    }
    console.log(JSON.stringify({ candidate: recorded.head, infraBlocker, observedRunId: checked.runId,
      correctionThread: corrections[0]?.thread ?? null }));
  } else if (declarative) {
    const result = await execute(task.run(input));
    assert.equal(result.status, 'accepted');
    assert.equal(result.head, failure === 'declarative-rework' || decisionRevisionMoves ? after : before);
    assert(events.some(event => event.name === 'rework-implementation-1') === (failure === 'declarative-rework' || decisionRevisionMoves));
    assert(events.filter(event => event.name === 'decision-receipt').every(event => event.purpose === 'review'));
  } else if (failure === 'green') {
    assert.equal((await execute(task.run(input))).status, 'accepted');
  } else if (startupRecovery) {
    const blocked = ['infra-invalid', 'infra-no-decision', 'infra-wrong-worker'].includes(failure);
    await expectOutcome(blocked ? /startup_failure_recovery_decision_(invalid|unavailable)/ : undefined);
    const reads = events.filter(event => event.name === 'observe');
    assert.equal(reads.length, failure === 'infra-retry' ? 3 : failure === 'infra-fix' ? 2 : 1);
    assert.equal(reads.filter(event => event.options?.retryRun === checked.runId).length, failure === 'infra-retry' ? 1 : 0);
    assert.equal(events.filter(event => event.name.endsWith('choose-startup-recovery')).length, 1);
    assert.equal(events.some(event => event.name === 'rework-implementation-1'), failure === 'infra-fix');
  } else if (['read-recovery', 'read-exhausted'].includes(failure)) {
    await expectOutcome(failure === 'read-exhausted' ? /budget exhausted .*--run 42/ : undefined);
    const reads = events.filter(event => event.name === 'observe');
    assert.equal(reads.length, 3);
    assert.equal(reads.filter(event => event.dispatch).length, 1);
    assert.equal(events.filter(event => event.name.endsWith('notify-implementer')).length, failure === 'read-exhausted' ? 1 : 0);
    assert(!events.some(event => event.name.startsWith('rework-implementation')));
  } else if (failure === 'infra') {
    await assert.rejects(execute(task.run(input)), /Candidate CI failure/);
    assert(!events.some(event => event.name.startsWith('rework-')));
  } else if (failure === 'acceptance-limit') {
    await assert.rejects(execute(task.run(input)), { message: `Acceptance refused: ${verdictUrl}` });
    assert.equal(events.filter(event => event.name.startsWith('rework-implementation-')).length, reworkLimit);
  } else {
    const result = await execute(task.run(input));
    const retry = events.find(event => event.name === 'rework-implementation-1');
    assert.equal(task.name, 'i247-task-implementation');
    assert.equal(result.status, 'accepted');
    assert.deepEqual(candidate(result.head), candidate(after));
    assert.equal(result.pr, 17);
    if (failure === 'infinite') assert(events.some(event => event.name === 'delivery-admission-6'));
    assert.equal(retry.thread, worker.threadId);
    const expectedBrief = { ci: checked.run, 'pr-conflict': conflictRework };
    assert(retry.brief.includes(expectedBrief[failure] ?? verdictUrl));
    if (failure === 'pr-conflict') {
      assert(events.filter(event => event.name === 'decision-receipt').every(event => event.head === after));
    }
    assert.equal(events.filter(event => event.name === 'open-implementer').length, 1);
    assert(events.some(event => event.name === 'authorize-rework-1'));
  }
  console.log(JSON.stringify({ failure, workflow: task.name, workSteps: events.filter(event => event.thread === worker.threadId).map(event => event.name) }));
} finally { rmSync(sandbox, { recursive: true, force: true }); }
