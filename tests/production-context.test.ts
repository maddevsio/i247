import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { stringify } from 'yaml';
import { runCli } from '../src/cli.js';
import { Factory } from '../src/domain/engine.js';
import type { Assignment, Task } from '../src/domain/types.js';
import { Store } from '../src/storage.js';
import { actors, configuration } from './fixture.js';

let directory: string;
let path: string;
let config: ReturnType<typeof configuration>;
let store: Store;
let factory: Factory;
let task: Task;
let assignment: Assignment;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'production-context-'));
  path = join(directory, 'state.sqlite');
  config = configuration();
  writeFileSync(join(directory, 'config.yaml'), stringify(config));
  store = new Store(path);
  factory = new Factory(config, store);
  task = factory.createTask(actors.coordinator, { requestId: 'context', projectId: 'sample', processId: 'feature', title: 'Deliver bounded task context' });
  assignment = factory.claim(actors.implementer, { taskId: task.id });
});
afterEach(() => {
  store.close();
  rmSync(directory, { recursive: true });
});

function read(command = 'context-get', role = 'implementer', selectors = ['--task', task.id], database = path) {
  let output = '';
  runCli(['--config', join(directory, 'config.yaml'), '--role', role, '--project', 'sample', '--db', database,
    ...selectors, command], text => { output = text; });
  return JSON.parse(output);
}

it('resolves task or assignment in a read-only restart snapshot, with separate supervision and delivery routes', () => {
  const before = readFileSync(path);
  const result = read('context-get', 'implementer', ['--assignment', assignment.id]);
  expect(result.production.tasks[0]).toMatchObject({ id: task.id, objective: task.title, expectedResult: task.title,
    revision: null, assignment, owner: { role: 'implementer', session: 'builder' } });
  expect(result.reportTo.role).toBe('coordinator');
  expect(result.reportTo.threadId).not.toBe(result.deliveryAuthority.threadId);
  expect(readFileSync(path)).toEqual(before);
  expect(read().production).toEqual(result.production);
  expect(result.production.tasks[0].permittedTools).not.toContain('task.advance');
});

it('rejects foreign, missing, wrong-stage and ended selectors without mutation', () => {
  expect(() => read('context-get', 'implementer', ['--assignment', 'absent'])).toThrow('Unknown assignment');
  expect(() => read('context-get', 'implementer', ['--task', 'absent'])).toThrow('Unknown task');
  expect(() => read('context-get', 'reviewer')).toThrow('Role does not own');
  const other = factory.createTask(actors.coordinator, { requestId: 'other', projectId: 'sample', processId: 'feature', title: 'Other' });
  expect(() => read('context-get', 'implementer', ['--task', other.id, '--assignment', assignment.id])).toThrow('Foreign or stale');
  for (const patch of [{ status: 'ended' }, { stage: 'review' }, { role: 'reviewer' }, { workCycle: 2 }]) {
    store.put('assignment', assignment.id, { ...assignment, ...patch });
    expect(() => read('context-get', 'implementer', ['--assignment', assignment.id])).toThrow('stale');
  }
  store.put('assignment', assignment.id, assignment);
  factory.stopTask(actors.coordinator, { taskId: task.id, reason: 'Pause' });
  expect(() => read('context-get', 'implementer', ['--assignment', assignment.id])).toThrow('stale');
  expect(read().production.tasks[0].nextAction).toContain('Resolve stop');
  task.projectId = 'other';
  store.put('task', task.id, task);
  expect(() => read()).toThrow('wrong project');
});

it('requires explicit database selectors and never creates a missing database', () => {
  expect(() => read('context-get', 'implementer', [])).toThrow('Baseline context');
  expect(() => read('context-get', 'implementer', ['--task', ''])).toThrow('nonempty');
  expect(() => read('context-get', 'implementer', ['--assignment', ''])).toThrow('nonempty');
  expect(() => read('context-get', 'implementer', ['--task', task.id], '')).toThrow('requires DB');
  expect(() => read('status', 'implementer', [])).toThrow('requires production.overview');
  expect(() => read('status', 'coordinator', [], join(directory, 'missing.sqlite'))).toThrow();
});

it('bounds status to active tasks, omits audit/history, and never infers readiness from old evidence', () => {
  factory.submitWork(actors.implementer, { taskId: task.id, revision: 'sha', summary: 'Work' });
  factory.recordCheck(actors.implementer, { taskId: task.id, revision: 'sha', passed: true, command: 'make check' });
  const ready = read('next', 'coordinator', []).tasks[0];
  expect(ready.actions[0]).toMatchObject({ missing: [], readiness: 'unverified' });
  factory.recordCheck(actors.implementer, { taskId: task.id, revision: 'sha', passed: false, command: 'make check' });
  expect(read('next', 'coordinator', []).tasks[0].actions[0].missing).toEqual(['check']);
  expect(read('status', 'coordinator', []).tasks[0].evidenceRefs).toHaveLength(2);
  factory.submitWork(actors.implementer, { taskId: task.id, revision: 'new-sha', summary: 'New work' });
  expect(read('status', 'coordinator', []).tasks[0].actions[0].missing).toEqual(['check']);
  for (let index = 0; index < 22; index++) {
    factory.createTask(actors.coordinator, { requestId: `more-${index}`, projectId: 'sample', processId: 'feature', title: 'Task' });
  }
  const result = read('status', 'coordinator', []);
  expect(result.truncated).toBe(true);
  expect(result.tasks).toHaveLength(20);
  expect(result.audit).toBeUndefined();
  expect(result.tasks[1].nextAction).toContain('Claim or launch');
});

it('uses configured terminal stages and shared work-cycle readiness without claiming content readiness', () => {
  const current = store.get<Task>('task', task.id)!;
  current.stage = 'acceptance';
  current.revision = 'sha';
  current.workAuthor = 'builder';
  current.assignmentId = null;
  current.evidence = [{ kind: 'acceptance', revision: 'sha', workCycle: 1, passed: true, sessionId: 'acceptor', detail: 'Independent acceptance' }];
  current.workCycle = 2;
  store.put('task', task.id, current);
  expect(read('next', 'coordinator', []).tasks[0].actions[1].missing).toContain('acceptance');
  current.workCycle = 1;
  store.put('task', task.id, current);
  expect(read('next', 'coordinator', []).tasks[0].actions[1].missing).not.toContain('acceptance');
  current.stage = 'done';
  store.put('task', task.id, current);
  expect(read('status', 'coordinator', []).tasks).toEqual([]);
  expect(read('status', 'coordinator').tasks[0].nextAction).toBe('Complete');
  current.title = 'x'.repeat(17000);
  store.put('task', task.id, current);
  expect(() => read('context-get', 'coordinator')).toThrow('exceeds 16384');
});

it('shows retained same-SHA evidence as insufficient after an actual rework transition', () => {
  const input = { taskId: task.id, revision: 'same-sha' };
  factory.submitWork(actors.implementer, { ...input, summary: 'Work' });
  factory.recordCheck(actors.implementer, { ...input, passed: true, command: 'make check' });
  let current = store.get<Task>('task', task.id)!;
  factory.advanceTask(actors.coordinator, { taskId: task.id, expectedVersion: current.version, transition: 'submit' });
  factory.claim(actors.reviewer, { taskId: task.id });
  factory.recordReview(actors.reviewer, { ...input, approved: true, summary: 'Review' });
  current = store.get<Task>('task', task.id)!;
  factory.advanceTask(actors.coordinator, { taskId: task.id, expectedVersion: current.version, transition: 'approve' });
  factory.claim(actors.acceptor, { taskId: task.id });
  factory.recordAcceptance(actors.acceptor, { ...input, accepted: true, summary: 'Accepted' });
  const before = read('next', 'coordinator').tasks[0];
  expect(before.actions[1]).toMatchObject({ missing: [], evidenceSatisfied: true, readiness: 'unverified' });
  current = store.get<Task>('task', task.id)!;
  factory.advanceTask(actors.coordinator, { taskId: task.id, expectedVersion: current.version, transition: 'rework' });
  const result = read('context-get', 'implementer').production.tasks[0];
  expect(result).toMatchObject({ revision: 'same-sha', workCycle: 2 });
  expect(result.actions[0]).toMatchObject({ missing: ['work', 'check'], evidenceSatisfied: false });
  expect(result.evidenceRefs).toHaveLength(4);
  expect(result.evidenceRefs.every((item: {workCycle: number}) => item.workCycle === 1)).toBe(true);
});

it('interprets legacy task and evidence cycles as one without writing normalization to SQLite', () => {
  factory.submitWork(actors.implementer, { taskId: task.id, revision: 'legacy-sha', summary: 'Work' });
  factory.recordCheck(actors.implementer, { taskId: task.id, revision: 'legacy-sha', passed: true, command: 'make check' });
  const current = store.get<Task>('task', task.id)!;
  const legacy = JSON.parse(JSON.stringify(current));
  delete legacy.workCycle;
  for (const evidence of legacy.evidence) delete evidence.workCycle;
  const legacyAssignment = JSON.parse(JSON.stringify(assignment));
  delete legacyAssignment.workCycle;
  store.put('task', task.id, legacy);
  store.put('assignment', assignment.id, legacyAssignment);
  const before = readFileSync(path);
  const result = read('context-get', 'implementer', ['--assignment', assignment.id]).production.tasks[0];
  expect(result.workCycle).toBe(1);
  expect(result.actions[0].missing).toEqual([]);
  expect(result.evidenceRefs.every((item: {workCycle: number}) => item.workCycle === 1)).toBe(true);
  expect(readFileSync(path)).toEqual(before);
  expect(store.get<Task>('task', task.id)).not.toHaveProperty('workCycle');
  const updated = factory.recordCheck(actors.implementer, { taskId: task.id, revision: 'legacy-sha', passed: false, command: 'make check' });
  expect(updated.evidence.at(-1)).toMatchObject({ workCycle: 1, passed: false });
  expect(read().production.tasks[0].actions[0].missing).toEqual(['check']);
});
