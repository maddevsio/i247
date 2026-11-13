import { assign, verbState } from '../fixtures/task-verb-fixture.js';
import { expect, it } from 'vitest';
import { setNativePriority } from '../fixtures/native-fixture.js';

it('rechecks native prerequisites before primary assignment even when labels and body are unchanged', () => {
  const native = verbState.f.native.issues.get(8)!;
  native.blockedBy.nodes = [verbState.f.native.issues.get(11)!];
  // Independent review remains available on an active task with open prerequisites.
  expect(() => assign('reviewer')).not.toThrow();
  const before = withoutPrimary();
  expect(() => assign('implementer', 'new-owner')).toThrow('Open native dependencies');
  expect(verbState.f.issues.get(8)!.body).toBe(before.body);
  expect(verbState.f.calls.slice(before.calls).every(call => !call.patch)).toBe(true);
});

it('refuses missing native type and a closure observed before primary assignment', () => {
  const before = withoutPrimary();
  const native = verbState.f.native.issues.get(8)!;
  native.issueType = null;
  expect(() => assign('implementer', 'new-owner')).toThrow('Native issue type missing');
  native.state = 'CLOSED';
  expect(() => assign('implementer', 'new-owner')).toThrow('Only open native tasks');
  expect(verbState.f.calls.slice(before.calls).every(call => !call.patch)).toBe(true);
});

it('refuses removed organization options before resolving native reserve privilege', () => {
  const { f } = verbState;
  f.config.projects.example.priorities = [{ name: 'critical', useCapacityReserve: true }];
  setNativePriority(f.native.issues.get(8)!, 'Urgent');
  f.native.catalog.field.options = [];
  expect(() => assign()).toThrow('Priority option Urgent missing');
  expect(f.calls.some(call => call.patch)).toBe(false);
});

function withoutPrimary() {
  const state = verbState.f.state();
  state.assignment!.active = false;
  verbState.f.setState(state);
  return { body: verbState.f.issues.get(8)!.body, calls: verbState.f.calls.length };
}
