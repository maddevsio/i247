import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

const failure = process.argv[2];
const reworkLimit = failure === 'infinite' ? 'infinite' : failure === 'acceptance-limit' ? 5 : 1;
const sandbox = mkdtempSync(join(tmpdir(), 'i247-task-loop-'));
const before = 'a'.repeat(40);
const after = (failure === 'infinite' ? '3' : failure === 'stale' ? 'a' : 'b').repeat(40);
const headFor = attempt => ['a', 'b', 'e', 'f', '1', '2', '3'][attempt].repeat(40);
let recorded;
const worker = { threadId: 'same-worker', environment: 'sandbox' };
const assignment = { run: 'management-run', issue: 878, requirements: 'approved-scope' };
const candidate = head => ({ repository: 'team/target', pr: 17, head });
const checked = { status: 'success', reason: 'green', base: 'c'.repeat(40), tested: 'd'.repeat(40), run: 'https://example.invalid/ci', attempts: 1, waitMs: 1, wait: false, rework: null };
const verdictUrl = 'https://example.invalid/pr/17#decision';
const events = [];
const ciRequests = [];
const effect = run => ({ *[Symbol.iterator]() { return yield () => run(AbortSignal.timeout(5000)); } });

const signal = new AbortController().signal;
globalThis.Effect = { fn: run => run, gen: run => ({ [Symbol.iterator]: run }), tryPromise: run => effect(() => run(signal)) };
globalThis.Schema = {
  Struct: fields => ({ fields }), NullOr: schema => schema, optional: schema => schema,
  Union: schemas => schemas, Literal: value => value,
  String: {}, Number: {}, Boolean: {},
};
globalThis.T3 = {
  workflow: (name, _options, run) => ({ name, run }),
  step: (name, _options, work) => effect(async () => { events.push({ name }); return execute(work[Symbol.iterator]()); }),
  agent: (name, options) => effect(() => {
    events.push({ name, thread: options.thread?.threadId, brief: options.brief });
    if (name === 'open-implementer') return { thread: worker, value: { briefingRead: true } };
    if (name.startsWith('briefing-')) return { thread: { threadId: name, environment: 'sandbox' }, value: { briefingRead: true } };
    if (name.startsWith('decision-')) return { thread: options.thread, value: {} };
    const attempt = name === 'implement-approved-issue' ? 0 : Number(name.split('-').at(-1));
    return { thread: options.thread, value: candidate(headFor(attempt)) };
  }),
  invoke: (name, definition, input, options) => effect(async () => {
    events.push({ name });
    if (input.recheck) {
      assert.equal(options.key, `${input.assignment.run}/recheck-${input.recheck.ordinal}`);
      return { outcome: 'completed', value: await execute(definition.run(input)) };
    }
    assert.equal(options.key, input.assignment.run);
    return { outcome: 'completed', value: { ...queuedCandidate(input.assignment), ci: checked } };
  }),
  wait: name => effect(() => { events.push({ name }); return { _tag: 'None' }; }),
  stop: reason => effect(() => { throw new Error(reason); }),
};
async function execute(iterator) {
  let step = iterator.next();
  while (!step.done) step = iterator.next(await step.value());
  return step.value;
}

const fixture = {
  assign: async () => assignment,
  route: () => ({ repository: 'team/target', base: 'main', branch: 'i247/issue-878', role: 'implementer', reworkLimit, project: 'sandbox', model: { instanceId: 'sandbox', model: 'fixture' } }),
  bind: async (_path, observed, thread) => { assert.deepEqual(observed, assignment); assert.deepEqual(thread, worker); return worker; },
  prepare: async (_path, observed, thread, previous) => {
    assert.deepEqual(observed, assignment);
    assert.deepEqual(thread, worker);
    assert.deepEqual(previous, recorded);
    return true;
  },
  submit: async (_path, observed, thread, value, rerun) => {
    assert.deepEqual(observed, assignment);
    assert.deepEqual(thread, worker);
    assert.equal(value.pr, 17);
    if (rerun) {
      assert.deepEqual(rerun.previous, recorded);
      assert.equal(value.head, headFor(rerun.attempt));
    }
    recorded = candidate(value.head);
    return recorded;
  },
  ci: async (_path, _assignment, selected, dispatch, checkpointSignal) => {
    assert.equal(checkpointSignal, signal);
    ciRequests.push(dispatch);
    if (failure === 'stale' && ciRequests.length === 1) return { ...checked, status: 'failure', reason: 'merge_result_base_stale' };
    return selected.head === before && ['ci', 'infra'].includes(failure)
      ? { ...checked, status: 'failure', reason: 'unsuccessful_conclusion', rework: failure === 'ci' ? 'Run tests: https://example.invalid/ci' : null }
      : checked;
  },
  decisionRoute: (_path, purpose) => ({ ...fixture.route(), role: purpose, positive: 'approve', negative: 'reject' }),
  publish: async (_path, _assignment, selected, purpose, thread, attempt) => {
    assert.equal(thread.threadId, `briefing-${attempt ? purpose + '-' + attempt : purpose}`);
    events.push({ name: 'decision-receipt', head: selected.head, purpose, attempt });
    const approved = failure === 'acceptance-limit' ? purpose === 'review' : selected.head === after || purpose !== (failure === 'infinite' ? 'acceptance' : failure);
    return { approved, publication: verdictUrl };
  },
  admit: async (_path, _assignment, selected) => {
    assert.deepEqual(selected, candidate(after));
    const fresh = events.filter(event => event.name === 'decision-receipt' && event.head === selected.head);
    assert.deepEqual(fresh.map(event => event.purpose), ['review', 'acceptance']);
    return { review: verdictUrl, acceptance: verdictUrl, ci: checked };
  },
};

const queuedCandidate = selected => ({ ...candidate(before), pr: selected.issue });

async function checkQueueDelivery(input) {
  const parallel = failure === 'parallel-delivery';
  const count = parallel ? 2 : 1;
  const refreshed = { ...checked, base: 'e'.repeat(40), tested: 'f'.repeat(40) };
  let headBase = checked.base;
  let attempts = 0;
  const released = [];
  let started = 0;
  let both;
  const accepted = new Promise(resolve => { both = resolve; });
  Object.assign(fixture, {
    claimQueue: async (_path, { checkpoint }, signal) => {
      assert(signal instanceof AbortSignal);
      const slot = Number(checkpoint.split('-')[1]);
      if (!checkpoint.endsWith('-1')) return { stopped: true, assignment: null, cursor: null };
      const issue = assignment.issue + slot - 1;
      return { stopped: false, assignment: { ...assignment, issue, run: `${assignment.run}/issue-${issue}` }, cursor: null };
    },
    releaseSlot: async (_path, scope) => { released.push(scope.issue); return true; },
    readPass: async () => ({ stopped: failure === 'delivery-stop' && attempts === 1 }),
    deliver: async (_path, actor, selected, revision, signal) => {
      assert(signal instanceof AbortSignal);
      assert.deepEqual(actor, { role: 'dispatch', sessionId: worker.threadId });
      assert.deepEqual({ repository: selected.candidate.repository, head: selected.candidate.head, pr: selected.candidate.pr }, queuedCandidate(selected.assignment));
      attempts++;
      if (!parallel && attempts === 1) throw new Error('GitHub temporarily unavailable before merge');
      if (parallel && ++started <= count) {
        if (started === count) both();
        await accepted;
      }
      if (revision.base !== headBase) return { status: 'stale', reason: 'base moved' };
      headBase = refreshed.base;
      events.push({ name: 'merged', issue: selected.assignment.issue });
      return { status: 'delivered', reason: null };
    },
    ci: async (_path, _scope, _candidate, dispatch) => {
      ciRequests.push(dispatch);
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
  adapter('runtime/management-observation.js', { readManagementRolePass: 'readPass' });
  adapter('task/workflow-task-admission.js', { claimManagementQueuePage: 'claimQueue', releaseManagementQueueSlot: 'releaseSlot' });
  adapter('delivery/workflow-delivery.js', { attemptAcceptedWorkflowDelivery: 'deliver' });
  adapter('ci/workflow-ci.js', { checkWorkflowCi: 'ci' });
  adapter('publication/workflow-decisions.js', { decisionRoute: 'decisionRoute', publishWorkflowDecision: 'publish' });
  const { queueLanes } = await import('../../../workflows/management-queue-v29.ts');
  const lanes = queueLanes({ ...input, run: assignment.run, project: 'fixture', coordinator: worker, role: 'dispatch', waitMs: 1 }, count);
  assert.deepEqual(await Promise.all(lanes.map(lane => execute(lane[Symbol.iterator]()))), Array(count).fill('STOP is active'));
  assert.equal(events.filter(event => event.name.startsWith('run-queued-task-')).length, count);
  assert(!events.some(event => event.name === 'open-implementer'));
  assert.equal(released.length, failure === 'delivery-stop' ? 0 : count);
  if (parallel) {
    assert.deepEqual(events.filter(event => event.name === 'recheck-decision').map(event => event.purpose), ['review', 'acceptance']);
    assert.deepEqual(ciRequests, [true]);
    assert.equal(events.filter(event => event.name === 'merged').length, 2);
  } else {
    assert(events.some(event => event.name === 'queue-1-1-deliver-1-retry'));
  }
}

function adapter(path, names) {
  writeFileSync(join(sandbox, path), Object.entries(names).map(([name, key]) => `export const ${name} = globalThis.i247Fixture.${key};`).join('\n'));
}

try {
  globalThis.i247Fixture = fixture;
  for (const module of ['runtime', 'task', 'ci', 'publication', 'delivery']) mkdirSync(join(sandbox, module));
  writeFileSync(join(sandbox, 'package.json'), '{"type":"module"}');
  adapter('task/workflow-task-admission.js', { assignWorkflowTask: 'assign' });
  adapter('task/workflow-implementation.js', { implementationRoute: 'route', bindImplementation: 'bind', prepareImplementationRework: 'prepare', submitImplementation: 'submit' });
  adapter('ci/workflow-ci.js', { checkWorkflowCi: 'ci' });
  adapter('publication/workflow-decisions.js', { decisionRoute: 'decisionRoute', publishWorkflowDecision: 'publish', checkWorkflowDeliveryAdmission: 'admit' });

  const { task } = await import('../../../workflows/task-implementation-v5/task.ts');
  const input = { assignment, configPath: 'sandbox.yaml', launcherPath: 'i247', runtimeRoot: pathToFileURL(join(sandbox, 'runtime') + sep).href };
  if (['delivery', 'delivery-stop', 'parallel-delivery'].includes(failure)) {
    await checkQueueDelivery(input);
  } else if (failure === 'infra') {
    await assert.rejects(execute(task.run(input)), /Candidate CI failure/);
    assert(!events.some(event => event.name.startsWith('rework-')));
  } else if (failure === 'acceptance-limit') {
    await assert.rejects(execute(task.run(input)), { message: `Acceptance refused: ${verdictUrl}` });
    assert.equal(events.filter(event => event.name.startsWith('rework-implementation-')).length, reworkLimit);
  } else if (failure === 'stale') {
    const result = await execute(task.run(input));
    assert.equal(result.head, before);
    assert.deepEqual(ciRequests, [true, true]);
    assert(events.some(event => event.name === 'ci-0-refresh-1'));
    assert(!events.some(event => event.name.startsWith('rework-')));
  } else {
    const result = await execute(task.run(input));
    const retry = events.find(event => event.name === 'rework-implementation-1');
    assert.equal(task.name, 'i247-task-implementation');
    assert.equal(result.status, 'accepted');
    assert.deepEqual(candidate(result.head), candidate(after));
    assert.equal(result.pr, 17);
    if (failure === 'infinite') assert(events.some(event => event.name === 'delivery-admission-6'));
    assert.equal(retry.thread, worker.threadId);
    assert(retry.brief.includes(failure === 'ci' ? checked.run : verdictUrl));
    assert.equal(events.filter(event => event.name === 'open-implementer').length, 1);
    assert(events.some(event => event.name === 'authorize-rework-1'));
  }
  console.log(JSON.stringify({ failure, workflow: task.name, workSteps: events.filter(event => event.thread === worker.threadId).map(event => event.name) }));
} finally { rmSync(sandbox, { recursive: true, force: true }); }
