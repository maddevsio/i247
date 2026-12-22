import { asymmetric } from '../../fixtures/assertions/asymmetric.js';
import { expect, it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { captureCoreFile, initializedInstallation, stateInstallation } from '../../fixtures/configuration/state-installation.js';
import { checkBindingPlacement, registerBinding, requireSessionPlacement, resolveBinding, sessionBindingKey } from '../../../src/config/state/bindings.js';
import type { BindingPlacement } from '../../../src/config/state/schema.js';

function graph() {
  const s = initializedInstallation();
  s.config.topology = { entrypoint: 'supervisor', actors: Object.fromEntries(Object.keys(s.config.roles).map(role => [role,
    role === 'implementer' || role === 'reviewer' ? { placement: 'delegate', parent: 'coordinator' } : { placement: 'standalone' },
  ])) };
  s.config.scheduling = { command: ['t3'], alias: 'test', schedules: {}, threads: {} };
  registerBinding(s.config, 'coordinator', 'parent-thread', 'Observed parent host receipt');
  return s;
}

const receipt: BindingPlacement = { kind: 'delegate', role: 'implementer', task: '749', parentRole: 'coordinator', parentThreadId: 'parent-thread' };

const actor = { role: receipt.role, sessionId: 'worker' };
const key = sessionBindingKey(actor.role, actor.sessionId, receipt.task);

it('keeps standalone pin precedence, mismatch and unknown liveness in the existing read shape', () => {
  const s = graph();
  s.config.scheduling!.threads.coordinator = 'pin';
  expect(resolveBinding(s.config, 'coordinator')).toMatchObject({ threadId: 'pin', provenance: 'config-pin', mismatch: true,
    stateStatus: 'available', liveness: 'unknown', recovery: null, registered: { threadId: 'parent-thread', placement: { kind: 'standalone', role: 'coordinator' } } });
  expect(resolveBinding(s.config, 'coordinator')).not.toHaveProperty('pinned');
});

it('records multiple task-scoped instances in the same core registry and validates actual parent receipts', () => {
  const s = graph();
  for (const thread of ['worker-a', 'worker-b']) {
    const key = sessionBindingKey('implementer', thread, '749');
    registerBinding(s.config, key, thread, 'Observed delegate host receipt', receipt);
    expect(requireSessionPlacement(s.config, { role: 'implementer', sessionId: thread }, '749')?.placement).toEqual(receipt);
  }
  expect(s.store.read()?.bindings).not.toHaveProperty('implementer');
  expect(resolveBinding(s.config, 'implementer').provenance).toBe('unresolved');
});

it.each([
  [{ ...receipt, parentRole: 'supervisor' }, 'Parent for implementer must be coordinator'],
  [{ ...receipt, parentThreadId: 'unknown-parent' }, 'is unobserved'],
  [{ kind: 'standalone', role: 'implementer' }, 'conflicts with the configured graph'],
  [{ kind: 'standalone', role: 'unconfigured' }, 'conflicts with the configured graph'],
] satisfies [BindingPlacement, string][])('rejects incompatible placement %j without altering state', (placement, problem) => {
  const s = graph(), before = s.store.read();
  expect(() => registerBinding(s.config, sessionBindingKey('implementer', 'worker', '749'), 'worker', 'Host receipt', placement)).toThrow(problem);
  expect(s.store.read()).toEqual(before);
});

it('requires task instance keys and refuses missing, stale and conflicting parent-pin observations', () => {
  const s = graph();
  expect(() => registerBinding(s.config, 'implementer', 'worker', 'Host receipt')).toThrow('task-scoped');
  expect(() => registerBinding(s.config, 'wrong-key', 'worker', 'Host receipt', receipt)).toThrow('Placement binding key must be');
  expect(() => requireSessionPlacement(s.config, actor)).toThrow('actual task');
  expect(requireSessionPlacement(s.config, actor, undefined, false)).toBeUndefined();
  expect(requireSessionPlacement(s.config, actor, '749', false)).toBeUndefined();
  expect(() => requireSessionPlacement(s.config, actor, '749')).toThrow('Missing current delegate placement receipt');
  registerBinding(s.config, key, 'worker', 'Host receipt', receipt);
  s.store.update((state, save) => { state!.bindings[key].status = 'stale'; save(state!); });
  expect(() => requireSessionPlacement(s.config, actor, '749')).toThrow('Missing current delegate placement receipt');
  s.config.scheduling!.threads.coordinator = 'different-parent';
  expect(() => registerBinding(s.config, key, 'worker', 'Host receipt', receipt)).toThrow('explicit configuration pin');
});

it('rejects graph changes and session/task metadata mismatches while preserving active work', () => {
  const s = graph();
  registerBinding(s.config, key, 'worker', 'Host receipt', receipt);
  s.store.update((state, save) => { state!.bindings[key].placement = { ...receipt, task: 'another-task' }; save(state!); });
  expect(() => requireSessionPlacement(s.config, actor, '749')).toThrow('another role or task');
  s.store.update((state, save) => { state!.bindings[key].placement = receipt; save(state!); });
  s.config.topology.actors = { ...s.config.topology.actors, implementer: { placement: 'standalone' } };
  expect(() => registerBinding(s.config, key, 'worker', 'Host receipt', receipt)).toThrow('conflicts with the configured graph');
  expect(() => requireSessionPlacement(s.config, actor, '749', false)).toThrow('conflicts with the configured graph');
  expect(() => requireSessionPlacement(s.config, { role: 'coordinator', sessionId: 'another' })).toThrow('Recorded session');
  expect(requireSessionPlacement(s.config, { role: 'coordinator', sessionId: 'another' }, undefined, false)).toBeUndefined();
  expect(requireSessionPlacement(s.config, { role: 'supervisor', sessionId: 'unrecorded' })).toBeUndefined();
});

it('retains unresolved/unavailable legacy reads, validates writer inputs and never repairs corrupt state', () => {
  const s = stateInstallation();
  delete s.config.supervisor; delete s.config.deliveryAuthority; delete s.config.scheduling;
  expect(() => checkBindingPlacement(s.config, receipt)).toThrow('is unobserved');
  expect(resolveBinding(s.config, 'missing')).toMatchObject({ provenance: 'unresolved', registered: null, liveness: 'unknown', recovery: asymmetric.any(String) });
  expect(() => registerBinding(s.config, 'missing', 'thread', 'Host receipt')).toThrow('State uninitialized');
  expect(() => registerBinding(s.config, '__proto__', 'thread', 'Host receipt')).toThrow('Binding requires');
  s.store.initialize();
  const path = join(s.store.directory, 'state.json');
  writeFileSync(path, '{corrupt');
  const expectUnchanged = captureCoreFile(s.store);
  expect(resolveBinding(s.config, 'missing').stateStatus).toContain('unavailable');
  expectUnchanged();
});

it('keeps arbitrary observed channel keys separate from inherited topology properties', () => {
  const s = graph();
  registerBinding(s.config, 'constructor', 'observed-channel', 'Actual channel receipt');
  expect(resolveBinding(s.config, 'constructor')).toMatchObject({ threadId: 'observed-channel', provenance: 'runtime-registered' });
  expect(resolveBinding(s.config, 'constructor').registered).not.toHaveProperty('placement');
});

it('preserves existing channel records and deliberate pins while observing placement on current records', () => {
  const s = initializedInstallation();
  s.config.supervisor = { threadId: 'supervision-pin' };
  s.config.deliveryAuthority = { kind: 'delegated-product-owner', scope: 'Fixture', threadId: 'authority-pin' };
  expect(registerBinding(s.config, 'supervision', 'old-supervision', 'Observed channel')).toMatchObject({ pinned: true });
  expect(resolveBinding(s.config, 'supervision')).toMatchObject({ threadId: 'supervision-pin', mismatch: true });
  expect(resolveBinding(s.config, 'delivery-authority').threadId).toBe('authority-pin');
  registerBinding(s.config, 'coordinator', 'parent-thread', 'Existing observed parent');
  s.store.update((state, save) => { delete state!.bindings.coordinator.placement; save(state!); });
  s.config.topology.actors = { coordinator: { placement: 'standalone' }, implementer: { placement: 'delegate', parent: 'coordinator' } };
  registerBinding(s.config, sessionBindingKey('implementer', 'worker', '749'), 'worker', 'Host receipt', receipt);
  expect(requireSessionPlacement(s.config, { role: 'implementer', sessionId: 'worker' }, '749')?.placement).toEqual(receipt);
  expect(requireSessionPlacement(s.config, { role: 'unconfigured', sessionId: 'unknown' })).toBeUndefined();
  const absent = stateInstallation();
  absent.config.topology.actors = { implementer: { placement: 'delegate', parent: 'coordinator' } };
  expect(() => requireSessionPlacement(absent.config, { role: 'implementer', sessionId: 'unknown' }, '749')).toThrow('Missing current delegate placement receipt');
});


it('requires matching explicit role placement for a native Orca session', () => {
  const { config } = graph();
  const session = { backend: 'orca', sessionId: 'native', surface: 'chat' } as const;
  expect(() => registerBinding(config, 'channel', 'different', 'Native observation', undefined, session)).toThrow('match --value');
  expect(() => registerBinding(config, 'channel', 'native', 'Native observation', undefined, session)).toThrow('explicit role placement');
});
