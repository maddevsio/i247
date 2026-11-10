import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { authorize, Factory } from '../src/domain/engine.js';
import { evidenceReadiness } from '../src/domain/readiness.js';
import type { Actor, Task, Assignment } from '../src/domain/types.js';
import { Store } from '../src/storage.js';
import { actors, configuration } from './fixture.js';

describe('durable factory state machine', () => {
  let directory: string;
  let store: Store;
  let factory: Factory;
  let config: ReturnType<typeof configuration>;
  const revision = 'commit-a';
  const { coordinator, implementer, reviewer, acceptor } = actors;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'factory-domain-'));
    config = configuration();
    config.roles.coordinator.tools.push('context.get');
    config.roles.implementer.tools.push('task.advance');
    store = new Store(join(directory, 'state.db'));
    factory = new Factory(config, store);
  });
  afterEach(() => {
    store.close();
    rmSync(directory, { recursive: true });
  });

  function create(requestId = 'request'): Task {
    return factory.createTask(coordinator, { requestId, projectId: 'sample', processId: 'feature', title: 'Deliver change' });
  }
  function current(id: string): Task { return factory.overview(coordinator).tasks.find(task => task.id === id)!; }
  function move(task: Task, transition: string, actor = coordinator): Task {
    return factory.advanceTask(actor, { taskId: task.id, expectedVersion: current(task.id).version, transition });
  }
  function work(task: Task): Task {
    factory.claim(implementer, { taskId: task.id });
    factory.submitWork(implementer, { taskId: task.id, revision, summary: 'Implemented' });
    return factory.recordEvidence(implementer, 'check', { taskId: task.id, revision, passed: true, detail: 'make check' });
  }
  function review(task: Task, actor: Actor = reviewer): Task {
    factory.claim(actor, { taskId: task.id });
    return factory.recordEvidence(actor, 'review', { taskId: task.id, revision, passed: true, detail: 'Independent review' });
  }

  it('completes an independently verified lifecycle and persists state and audit across restart', () => {
    let task = work(create());
    expect(factory.contextProject(implementer, { taskId: task.id })).toEqual(config.projects.sample);
    expect(factory.contextProject(coordinator, { taskId: task.id })).toEqual(config.projects.sample);
    task = move(task, 'submit', implementer);
    task = move(review(task), 'approve');
    factory.claim(acceptor, { taskId: task.id });
    task = factory.recordEvidence(acceptor, 'acceptance', { taskId: task.id, revision, passed: true, detail: 'Criteria met' });
    task = move(task, 'finish');
    expect(task.stage).toBe('done');
    expect(task.assignmentId).toBeNull();
    expect(factory.overview(coordinator).audit.at(-1)).toMatchObject({ action: 'transition:finish', version: task.version });
    store.close();
    store = new Store(join(directory, 'state.db'));
    factory = new Factory(config, store);
    expect(current(task.id)).toEqual(task);
    expect(() => factory.claim(implementer, { taskId: task.id })).toThrow('Role does not own');
    expect(() => factory.requestLaunch(coordinator, { taskId: task.id, requestId: 'terminal' })).toThrow('Terminal');
    expect(() => factory.stopTask(coordinator, { taskId: task.id, reason: 'too late' })).toThrow('Completed');
  });

  it('rejects unauthorized actors and invalid intake without modifying state', () => {
    for (const actor of [{ role: 'missing', sessionId: 'a' }, { role: 'constructor', sessionId: 'a' }, { role: 'coordinator', sessionId: ' ' }]) {
      expect(() => authorize(config, actor, 'task.create')).toThrow('Forbidden');
    }
    expect(() => factory.createTask(implementer, { requestId: 'x', projectId: 'sample', processId: 'feature', title: 'x' })).toThrow('Forbidden');
    const input = { requestId: 'x', projectId: 'sample', processId: 'feature', title: 'x' };
    for (const patch of [{ projectId: 'missing' }, { processId: 'missing' }, { requestId: ' ' }, { title: '' }]) {
      expect(() => factory.createTask(coordinator, { ...input, ...patch })).toThrow();
    }
    const task = create();
    expect(create()).toEqual(task);
    for (const patch of [{ projectId: 'other' }, { processId: 'other' }, { title: 'other' }]) {
      expect(() => factory.createTask(coordinator, { ...input, requestId: task.requestId, title: task.title, ...patch })).toThrow('different payload');
    }
    expect(factory.overview(coordinator).tasks).toHaveLength(1);
    expect(() => factory.claim(implementer, { taskId: 'missing' })).toThrow('Unknown task');
  });

  it.each(['constructor', '__proto__', 'toString'])('rejects inherited config key %s without persisting task or audit', (key) => {
    const before = factory.overview(coordinator);
    const input = { requestId: 'prototype-key', projectId: 'sample', processId: 'feature', title: 'Invalid intake' };
    for (const field of ['projectId', 'processId'] as const) {
      expect(() => factory.createTask(coordinator, { ...input, [field]: key })).toThrow(`Unknown ${field === 'projectId' ? 'project' : 'process'}`);
      expect(factory.overview(coordinator)).toEqual(before);
    }
  });

  it('arbitrates claims across SQLite connections and preserves the winner', () => {
    const task = create();
    const otherStore = new Store(join(directory, 'state.db'));
    const otherFactory = new Factory(config, otherStore);
    const assignment = factory.claim(implementer, { taskId: task.id });
    expect(otherFactory.claim(implementer, { taskId: task.id })).toEqual(assignment);
    expect(() => otherFactory.claim({ ...implementer, sessionId: 'competitor' }, { taskId: task.id })).toThrow('already claimed');
    otherStore.close();
    expect(store.get('assignment', assignment.id)).toEqual(assignment);
    expect(store.get('task', 'missing')).toBeUndefined();
    expect(() => factory.submitWork(coordinator, { taskId: task.id, revision, summary: 'forged' })).toThrow('Forbidden');
  });

  it('requires an active owned assignment and current passing evidence', () => {
    const task = create();
    const submit = (actor: Actor, targetRevision = revision) => factory.submitWork(actor, { taskId: task.id, revision: targetRevision, summary: 'change' });
    expect(() => submit(implementer)).toThrow('ownership');
    factory.claim(implementer, { taskId: task.id });
    expect(() => submit({ ...implementer, sessionId: 'intruder' })).toThrow('ownership');
    expect(() => factory.recordEvidence(implementer, 'check', { taskId: task.id, revision, passed: true, detail: 'check' })).toThrow('stale or absent');
    expect(() => submit(implementer, '')).toThrow('Revision');
    submit(implementer);
    submit(implementer);
    expect(() => move(task, 'submit')).toThrow('Missing passing check');
    factory.recordEvidence(implementer, 'check', { taskId: task.id, revision, passed: false, detail: 'failed' });
    expect(() => move(task, 'submit')).toThrow('Missing passing check');
    expect(() => factory.recordEvidence(implementer, 'check', { taskId: task.id, revision: 'old', passed: true, detail: 'check' })).toThrow('stale');
    factory.recordEvidence(implementer, 'check', { taskId: task.id, revision, passed: true, detail: 'passed' });
    expect(() => factory.advanceTask(coordinator, { taskId: task.id, expectedVersion: 0, transition: 'submit' })).toThrow('Stale task');
    for (const transition of ['missing', 'constructor', '__proto__', 'toString']) {
      expect(() => move(task, transition)).toThrow('Unknown transition');
    }
    move(task, 'submit');
    expect(() => factory.contextProject(implementer, { taskId: task.id })).toThrow('ownership');
  });

  it('rejects self-review and invalidates review/check evidence when the revision changes', () => {
    let task = move(work(create()), 'submit');
    const sameSession = { ...reviewer, sessionId: implementer.sessionId };
    expect(() => review(task, sameSession)).toThrow('independent');
    task = move(task, 'rework');
    task = work(task);
    task = move(task, 'submit');
    task = review(task);
    task = move(task, 'rework');
    factory.claim(implementer, { taskId: task.id });
    task = factory.submitWork(implementer, { taskId: task.id, revision: 'commit-b', summary: 'Revised code' });
    expect(task.evidence.at(-1)).toMatchObject({ kind: 'work', revision: 'commit-b', workCycle: 3 });
    expect(() => move(task, 'submit')).toThrow('Missing passing check');
  });

  it('requires fresh same-SHA work, check, review and independent acceptance after rework and restart', () => {
    let task = move(review(move(work(create()), 'submit')), 'approve');
    factory.claim(acceptor, { taskId: task.id });
    task = factory.recordEvidence(acceptor, 'acceptance', { taskId: task.id, revision, passed: true, detail: 'Initial acceptance' });
    const history = task.evidence;
    task = move(task, 'rework');
    expect(task.workCycle).toBe(2);
    expect(task.evidence).toEqual(history);
    expect(() => move(task, 'submit')).toThrow('Missing passing work, check');
    store.close();
    store = new Store(join(directory, 'state.db'));
    factory = new Factory(config, store);
    factory.claim(implementer, { taskId: task.id });
    expect(() => factory.recordEvidence(implementer, 'check', { taskId: task.id, revision, passed: true, detail: 'Old work' })).toThrow('requires submitted work');
    factory.submitWork(implementer, { taskId: task.id, revision, summary: 'Reconfirmed same code' });
    expect(() => move(task, 'submit')).toThrow('Missing passing check');
    factory.recordEvidence(implementer, 'check', { taskId: task.id, revision, passed: true, detail: 'Fresh declaration' });
    task = move(task, 'submit');
    expect(() => move(task, 'approve')).toThrow('Missing passing review');
    task = move(review(task), 'approve');
    expect(() => move(task, 'finish')).toThrow('Missing passing acceptance');
    const sameReviewer = { ...acceptor, sessionId: reviewer.sessionId };
    factory.claim(sameReviewer, { taskId: task.id });
    expect(() => factory.recordEvidence(sameReviewer, 'acceptance', { taskId: task.id, revision, passed: true, detail: 'Self acceptance' })).toThrow('independent');
    factory.stopTask(coordinator, { taskId: task.id, reason: 'Replace conflicted acceptor' });
    factory.resumeTask(coordinator, { taskId: task.id });
    factory.claim({ ...acceptor, sessionId: implementer.sessionId }, { taskId: task.id });
    expect(() => factory.recordEvidence({ ...acceptor, sessionId: implementer.sessionId }, 'acceptance', { taskId: task.id, revision, passed: true, detail: 'Author acceptance' })).toThrow('independent');
    factory.stopTask(coordinator, { taskId: task.id, reason: 'Independent session required' });
    factory.resumeTask(coordinator, { taskId: task.id });
    factory.claim(acceptor, { taskId: task.id });
    factory.recordEvidence(acceptor, 'acceptance', { taskId: task.id, revision, passed: true, detail: 'Fresh acceptance' });
    factory.recordEvidence(acceptor, 'acceptance', { taskId: task.id, revision, passed: false, detail: 'Latest rejection' });
    expect(() => move(task, 'finish')).toThrow('Missing passing acceptance');
    factory.recordEvidence(acceptor, 'acceptance', { taskId: task.id, revision, passed: true, detail: 'Resolved' });
    task = move(task, 'finish');
    expect(task.stage).toBe('done');
    expect(task.evidence.slice(0, history.length)).toEqual(history);
  });

  it('persists launch intent before explicit binding and rejects stale or conflicting bindings', () => {
    const task = create();
    const input = { taskId: task.id, requestId: 'launch' };
    const intent = factory.requestLaunch(coordinator, input);
    expect(intent).toMatchObject({ status: 'pending', role: 'implementer', profile: 'default' });
    expect(intent.projectRoot).toBe(config.projects.sample.root);
    expect(intent.t3ProjectId).toBeNull();
    expect(factory.requestLaunch(coordinator, input)).toEqual(intent);
    const another = create('another');
    expect(() => factory.requestLaunch(coordinator, { ...input, taskId: another.id })).toThrow('another task');
    const binding = { intentId: intent.id, threadId: 't3-id', link: 't3-thread://example/thread' };
    expect(() => factory.bindLaunch(coordinator, { ...binding, intentId: 'missing' })).toThrow('Unknown launch');
    for (const patch of [{ threadId: ' ' }, { link: 'https://fake' }]) {
      expect(() => factory.bindLaunch(coordinator, { ...binding, ...patch })).toThrow('real T3');
    }
    expect(factory.bindLaunch(coordinator, binding).status).toBe('bound');
    expect(factory.bindLaunch(coordinator, binding).status).toBe('bound');
    expect(() => factory.bindLaunch(coordinator, { ...binding, threadId: 'other' })).toThrow('already bound');
    const secondIntent = factory.requestLaunch(coordinator, { taskId: another.id, requestId: 'second' });
    expect(() => factory.bindLaunch(coordinator, { ...binding, intentId: secondIntent.id })).toThrow('already bound to another session');
    const stale = factory.requestLaunch(coordinator, { taskId: task.id, requestId: 'stale' });
    move(work(task), 'submit');
    expect(() => factory.requestLaunch(coordinator, input)).toThrow('earlier stage');
    expect(() => factory.bindLaunch(coordinator, { ...binding, intentId: stale.id, threadId: 'new' })).toThrow('earlier stage');
    config.projects.sample.t3ProjectId = 'registered-project';
    expect(factory.requestLaunch(coordinator, { taskId: task.id, requestId: 'review' }).t3ProjectId).toBe('registered-project');
    expect(factory.overview(coordinator).sessions).toHaveLength(1);
  });

  it('records direct human stop, keeps it through restart and requires coordinator resume', () => {
    const task = create();
    factory.claim(implementer, { taskId: task.id });
    expect(() => factory.stopTask(implementer, { taskId: task.id, reason: ' ' })).toThrow('reason');
    const intent = factory.requestLaunch(coordinator, { taskId: task.id, requestId: 'held' });
    expect(factory.stopTask(implementer, { taskId: task.id, reason: 'User ended work' }).stopped).toBe(true);
    const operations = [
      () => factory.claim(implementer, { taskId: task.id }),
      () => factory.submitWork(implementer, { taskId: task.id, revision, summary: 'late' }),
      () => move(task, 'submit'),
      () => factory.requestLaunch(coordinator, { taskId: task.id, requestId: 'new' }),
      () => factory.bindLaunch(coordinator, { intentId: intent.id, threadId: 'held', link: 't3-thread://held' }),
    ];
    for (const operation of operations) expect(operation).toThrow('stopped');
    store.close();
    store = new Store(join(directory, 'state.db'));
    factory = new Factory(config, store);
    expect(current(task.id).stopReason).toBe('User ended work');
    config.roles.implementer.tools.push('task.resume');
    expect(() => factory.resumeTask(implementer, { taskId: task.id })).toThrow('Only coordinator');
    expect(factory.resumeTask(coordinator, { taskId: task.id }).stopped).toBe(false);
    expect(() => factory.requestLaunch(coordinator, { taskId: task.id, requestId: intent.requestId })).toThrow('earlier stage activation');
    expect(() => factory.bindLaunch(coordinator, { intentId: intent.id, threadId: 'resumed', link: 't3-thread://resumed' })).toThrow('earlier stage activation');
    expect(() => factory.resumeTask(coordinator, { taskId: task.id })).toThrow('not stopped');
    factory.stopTask(coordinator, { taskId: task.id, reason: 'Pause without owner' });
    expect(current(task.id).assignmentId).toBeNull();
  });

  it('does not resurrect launch intents when rework returns to the same named stage', () => {
    const task = create();
    const launch = factory.requestLaunch(coordinator, { taskId: task.id, requestId: 'first-activation' });
    const reviewing = move(work(task), 'submit');
    const reworking = move(reviewing, 'rework');
    expect(reworking.stage).toBe(launch.stage);
    expect(reworking.activation).toBeGreaterThan(launch.activation);
    expect(() => factory.bindLaunch(coordinator, { intentId: launch.id, threadId: 'late', link: 't3-thread://late' })).toThrow('earlier stage activation');
    expect(() => factory.requestLaunch(coordinator, { taskId: task.id, requestId: launch.requestId })).toThrow('earlier stage activation');
    const replacement = factory.requestLaunch(coordinator, { taskId: task.id, requestId: 'replacement' });
    expect(replacement.activation).toBe(reworking.activation);
  });

  it('loads legacy active ownership and evidence without mutating read-only projections', () => {
    const task = work(create());
    const assignment = store.get<Assignment>('assignment', current(task.id).assignmentId!)!;
    const legacy = JSON.parse(JSON.stringify(task));
    delete legacy.workCycle;
    for (const evidence of legacy.evidence) delete evidence.workCycle;
    const oldAssignment = JSON.parse(JSON.stringify(assignment));
    delete oldAssignment.workCycle;
    store.put('task', task.id, legacy);
    store.put('assignment', assignment.id, oldAssignment);
    expect(evidenceReadiness(legacy, { requires: ['work', 'check'] })).toEqual([]);
    expect(legacy.workCycle).toBeUndefined();
    expect(legacy.evidence[0].workCycle).toBeUndefined();
    expect(factory.recordEvidence(implementer, 'check', { taskId: task.id, revision, passed: true, detail: 'Legacy owner check declaration' }).workCycle).toBe(1);
    for (const patch of [{ status: 'ended' }, { taskId: 'foreign' }, { stage: 'review' }, { workCycle: 2 }]) {
      store.put('assignment', assignment.id, { ...oldAssignment, ...patch });
      expect(() => factory.claim(implementer, { taskId: task.id })).toThrow('ownership');
      expect(() => factory.submitWork(implementer, { taskId: task.id, revision, summary: 'Invalid ownership' })).toThrow('ownership');
    }
  });

  it('permits independently authored acceptance without optional review but still reports required review missing', () => {
    config.processes.feature.stages.implementation.transitions.submit.to = 'acceptance';
    const task = move(work(create()), 'submit');
    factory.claim(acceptor, { taskId: task.id });
    factory.recordEvidence(acceptor, 'acceptance', { taskId: task.id, revision, passed: true, detail: 'Review separately required by finish' });
    expect(() => move(task, 'finish')).toThrow('Missing passing review');
  });

  it('rolls back an atomic unit after failure', () => {
    expect(() => store.atomic(() => {
      store.put('scratch', 'x', { saved: false });
      throw new Error('rollback');
    })).toThrow('rollback');
    expect(store.list('scratch')).toEqual([]);
  });
});
