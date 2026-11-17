import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { stateInstallation } from '../fixtures/configuration/state-installation.js';
import { recordStartedSession } from '../../src/task/session-binding.js';

it('atomically records the verified actual role/session without granting authority or dropping STOP and obligations', () => {
  const s = stateInstallation(), actor = { role: 'implementer', sessionId: 'actual-thread' };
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
