import { expect, it, onTestFinished, vi } from 'vitest';
import { stateInstallation } from '../fixtures/configuration/state-installation.js';
import { observeInvocation, registerGuard } from '../../src/state/state-guards.js';
import { requireStopped } from '../../src/config/state/state-admission.js';
import * as fs from 'node:fs';
import { join } from 'node:path';

vi.mock('node:fs', async original => {
  const actual = await original<typeof fs>();
  return { ...actual, mkdirSync: vi.fn(actual.mkdirSync) };
});

it('observes actual writer PIDs, prunes only proven-dead records and invalidates older reconciliation', () => {
  const s = stateInstallation();
  expect(observeInvocation(s.config, 'actual CLI')).toMatchObject({ status: 'unknown' });
  expect(() => registerGuard(s.config, 'writer', String(process.pid), 'Observed current PID')).toThrow('Initialize or restore');
  s.store.initialize();
  s.store.update((state, save) => {
    state!.guards.dead = { pid: 112233, source: 'old writer', observedAt: new Date().toISOString() };
    state!.guards.unknown = { pid: 223344, source: 'unknown writer', observedAt: new Date().toISOString() };
    state!.recovery.status = 'operator-reconciled';
    state!.pending.push({ id: 'loan', source: 'Guard', obligation: 'return' }); save(state!);
  });
  const realKill = process.kill.bind(process);
  const kill = vi.spyOn(process, 'kill').mockImplementation((pid, signal) => {
    if (pid === 112233) throw Object.assign(new Error('absent'), { code: 'ESRCH' });
    if (pid === 223344) throw Object.assign(new Error('unknown'), { code: 'EPERM' });
    return realKill(pid, signal);
  });
  onTestFinished(() => kill.mockRestore());
  observeInvocation(s.config, 'actual CLI');
  const observed = s.store.read()!;
  expect(observed.guards.dead).toBeUndefined();
  expect(observed.guards.unknown.pid).toBe(223344);
  expect(observed.guards[`process:${process.pid}`].pid).toBe(process.pid);
  expect(observed.recovery.status).toBe('unknown');
  expect(observed.pending).toHaveLength(1);
  expect(() => requireStopped(observed)).toThrow('unknown');
  expect(() => registerGuard(s.config, 'unknown', String(process.pid), 'Observed replacement')).toThrow('Previous guard');
});

it('does not replace an active or unknown named guard and requires new observation after replacement', () => {
  const s = stateInstallation(); s.store.initialize();
  for (const values of [['', '1', 'source'], ['writer', '0', 'source'], ['writer', '1.5', 'source'], ['writer', '1', ' ']]) {
    expect(() => registerGuard(s.config, ...values as [string, string, string])).toThrow('requires');
  }
  let absent = false;
  const realKill = process.kill.bind(process);
  const kill = vi.spyOn(process, 'kill').mockImplementation((pid, signal) => {
    if (pid === 112233 && absent) throw Object.assign(new Error('absent'), { code: 'ESRCH' });
    if (pid === 112233) return true;
    return realKill(pid, signal);
  });
  onTestFinished(() => kill.mockRestore());
  registerGuard(s.config, 'loop', '112233', 'observed before stop');
  expect(() => registerGuard(s.config, 'loop', String(process.pid), 'new loop')).toThrow('Previous guard');
  expect(s.store.read()?.guards.loop.pid).toBe(112233);
  absent = true;
  expect(() => registerGuard(s.config, 'missing', '112233', 'absent')).toThrow('observed live');
  registerGuard(s.config, ' loop ', String(process.pid), 'new loop after observed stop');
  expect(s.store.read()?.guards.loop.pid).toBe(process.pid);
  expect(s.store.read()?.recovery.status).toBe('unknown');
});

it('registers constructor-named purposes without treating inherited properties as live guards', () => {
  const s = stateInstallation(); s.store.initialize();
  registerGuard(s.config, 'constructor', String(process.pid), 'Actual observed process');
  expect(s.store.read()?.guards['constructor'].pid).toBe(process.pid);
  expect(() => registerGuard(s.config, '__proto__', String(process.pid), 'actual')).toThrow('requires');
});

it('refuses admission if the previously observed core disappears before the writer lock is acquired', () => {
  const s = stateInstallation(); s.store.initialize();
  const original = vi.mocked(fs.mkdirSync).getMockImplementation()!;
  vi.mocked(fs.mkdirSync).mockImplementationOnce((...args) => {
    const result = original(...args);
    fs.rmSync(join(s.store.directory, 'state.json'));
    return result;
  });
  expect(() => observeInvocation(s.config, 'Actual writer')).toThrow('State disappeared');
  expect(s.store.read()).toBeUndefined();
});
