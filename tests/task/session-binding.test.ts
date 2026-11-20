import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { stateInstallation } from '../fixtures/configuration/state-installation.js';
import { recordStartedSession } from '../../src/task/session-binding.js';
import { registerBinding, sessionBindingKey } from '../../src/config/state/bindings.js';

it('atomically records the verified actual role/session without granting authority or dropping STOP and obligations', () => {
  const s = stateInstallation(), actor = { role: 'implementer', sessionId: 'actual-thread' };
  s.config.topology.actors = { ...s.config.topology.actors, implementer: { placement: 'standalone' } };
  expect(recordStartedSession(s.config, actor, '747', 'verified-readback')).toMatchObject({ status: 'unknown' });
  s.store.initialize();
  s.store.update((state, save) => {
    state!.stop = { active: true, source: 'OWNER STOP' };
    state!.pending = [{ id: 'loan', source: 'Guard', obligation: 'return' }];
    state!.recovery.status = 'operator-reconciled'; save(state!);
  });
  expect(recordStartedSession(s.config, actor, '747', 'verified-readback')).toMatchObject({ status: 'registered', key: 'role-session:implementer:actual-thread' });
  expect(s.store.read()).toMatchObject({ stop: { active: true }, pending: [{ id: 'loan' }], recovery: { status: 'unknown', hold: true },
    bindings: { 'role-session:implementer:actual-thread': { threadId: 'actual-thread', source: 'task-start:747:verified-readback', status: 'registered' } } });
  const path = join(s.store.directory, 'state.json'), before = readFileSync(path, 'utf8');
  expect(() => recordStartedSession(s.config, { ...actor, sessionId: '' }, '747', 'invalid')).toThrow();
  expect(readFileSync(path, 'utf8')).toBe(before);
  writeFileSync(path, '{corrupt');
  expect(() => recordStartedSession(s.config, actor, '747', 'verified-readback')).toThrow('Corrupt');
  expect(readFileSync(path, 'utf8')).toBe('{corrupt');
});

it('links verified starts to existing task-specific host placement receipts without global worker bindings', () => {
  const s = stateInstallation(); s.store.initialize();
  s.config.topology.actors = Object.fromEntries(Object.keys(s.config.roles).map(role => [role,
    role === 'implementer' ? { placement: 'delegate', parent: 'coordinator' } : { placement: 'standalone' },
  ]));
  registerBinding(s.config, 'coordinator', 'parent', 'Observed parent receipt');
  const actor = { role: 'implementer', sessionId: 'actual-worker' };
  expect(() => recordStartedSession(s.config, actor, '749', 'readback')).toThrow('Missing current delegate placement receipt');
  const key = sessionBindingKey(actor.role, actor.sessionId, '749');
  const placement = { kind: 'delegate' as const, role: actor.role, parentRole: 'coordinator', parentThreadId: 'parent', task: '749' };
  registerBinding(s.config, key, actor.sessionId, 'Actual delegate host receipt', placement);
  const before = s.store.read();
  expect(recordStartedSession(s.config, actor, '749', 'verified-readback')).toMatchObject({ status: 'registered', key, authority: asymmetric.stringContaining('External verified assignment') });
  expect(s.store.read()?.bindings[key]).toMatchObject({ placement, source: 'task-start:749:verified-readback' });
  expect(s.store.read()?.pending).toEqual(before?.pending);
  expect(s.store.read()?.stop).toEqual(before?.stop);
  expect(s.store.read()?.bindings).not.toHaveProperty('implementer');
});
