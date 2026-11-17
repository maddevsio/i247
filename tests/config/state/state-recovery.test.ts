import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import * as filesystem from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { temporaryDirectory } from '../../fixtures/temp-directory.js';
import { configuration } from '../../fixtures/config-fixture.js';
import { coreStore } from '../../../src/config/state/core-store.js';
import { resetState } from '../../../src/state/state-maintenance.js';
import { restoreState } from '../../../src/state/state-recovery.js';
import { resolveObligation } from '../../../src/state/state-reconciliation.js';
import { finishSnapshot } from '../../../src/state/state-snapshot.js';
import { onTestFinished } from 'vitest';

function stoppedInstallation() {
  const temp = temporaryDirectory('state-recovery-'); onTestFinished(temp.remove);
  const config = configuration(); config.state.directory = join(temp.path, 'managed');
  const store = coreStore(config); store.initialize();
  const kill = vi.spyOn(process, 'kill').mockImplementation(() => { throw Object.assign(new Error('absent'), { code: 'ESRCH' }); });
  onTestFinished(() => kill.mockRestore());
  store.update((state, save) => {
    state!.guards.writer = { pid: 112233, source: 'observed previous writer', observedAt: new Date().toISOString() };
    state!.recovery = { hold: true, status: 'operator-reconciled', source: 'External stopped boundary verified', at: new Date().toISOString() };
    state!.stop = { active: true, source: 'OWNER STOP' }; save(state!);
  });
  return { temp, config, store };
}
const area = { name: 'owned', validate: (value: unknown) => value !== null && typeof value === 'object', disposable: () => false };

it('restores the complete owned snapshot and resumes an interrupted copy without discarding STOP', () => {
  const { config, store } = stoppedInstallation();
  mkdirSync(join(store.directory, 'owned'), { mode: 0o700 });
  writeFileSync(join(store.directory, 'owned', 'record.json'), '{"pending":false}', { mode: 0o600 });
  resetState(config, 'all', `destroy:${config.id}:all`, [area]);
  expect(existsSync(join(store.directory, 'owned', 'record.json'))).toBe(false);
  const copy = filesystem.copyFileSync;
  const spy = vi.spyOn(filesystem, 'copyFileSync').mockImplementation((source, target, ...rest) => {
    if (String(target).endsWith('record.json')) throw new Error('interrupted copy');
    return copy(source, target, ...rest);
  });
  expect(() => restoreState(config, `${store.directory}.snapshot`, true, [area])).toThrow('interrupted copy');
  expect(store.read()?.restoration?.files).toEqual(['owned/record.json']);
  expect(() => store.update(() => {})).toThrow('restore pending');
  spy.mockRestore();
  restoreState(config, `${store.directory}.snapshot`, true, [area]);
  expect(readFileSync(join(store.directory, 'owned', 'record.json'), 'utf8')).toBe('{"pending":false}');
  expect(store.read()).toMatchObject({ recovery: { status: 'unknown', hold: true }, stop: { active: true } });
  expect(store.read()?.restoration).toBeUndefined();
});

it('rejects tampered or incomplete snapshots before modifying the active installation', () => {
  const { config, store } = stoppedInstallation();
  resetState(config, 'all', `destroy:${config.id}:all`);
  const path = join(`${store.directory}.snapshot`, 'state.json');
  const baseline = readFileSync(join(store.directory, 'state.json'), 'utf8');
  writeFileSync(path, readFileSync(path, 'utf8').replace('OWNER STOP', 'tampered provenance'));
  expect(() => restoreState(config, `${store.directory}.snapshot`, true)).toThrow('digest mismatch');
  expect(readFileSync(join(store.directory, 'state.json'), 'utf8')).toBe(baseline);
  rmSync(join(`${store.directory}.snapshot`, 'snapshot.json'));
  expect(() => restoreState(config, `${store.directory}.snapshot`, true)).toThrow();
  expect(readFileSync(join(store.directory, 'state.json'), 'utf8')).toBe(baseline);
});

it('blocks orphaned atomic writes and preserves staged and corrupt originals during explicit recovery', () => {
  const { config, store } = stoppedInstallation();
  resetState(config, 'all', `destroy:${config.id}:all`);
  const staged = join(store.directory, 'interrupted.tmp');
  writeFileSync(staged, '{"stop":{"active":true}}', { mode: 0o600 });
  expect(() => store.read()).toThrow('Interrupted atomic');
  expect(() => store.initialize()).toThrow('Interrupted atomic');
  writeFileSync(join(store.directory, 'state.json'), '{broken');
  restoreState(config, `${store.directory}.snapshot`, true);
  expect(readFileSync(join(`${store.directory}.recovery-original`, 'interrupted.tmp'), 'utf8')).toContain('stop');
  expect(readFileSync(join(`${store.directory}.recovery-original`, 'state.json'), 'utf8')).toBe('{broken');
  expect(existsSync(staged)).toBe(false);
  expect(store.read()?.recovery.hold).toBe(true);
});

it('refuses recovery without observed guard inventory and records selected obligation evidence once', () => {
  const { config, store } = stoppedInstallation();
  const snapshot = `${store.directory}.snapshot`; mkdirSync(snapshot, { mode: 0o700 });
  const state = store.read()!; state.guards = {};
  writeFileSync(join(snapshot, 'state.json'), JSON.stringify(state), { mode: 0o600 });
  finishSnapshot(config, snapshot, ['state.json'], 'all', state.installation.id);
  writeFileSync(join(store.directory, 'state.json'), '{broken');
  expect(() => restoreState(config, snapshot, true)).toThrow('unverified');
  expect(readFileSync(join(store.directory, 'state.json'), 'utf8')).toBe('{broken');
  writeFileSync(join(store.directory, 'state.json'), JSON.stringify(state));
  store.update((current, save) => { current!.pending.push({ id: 'loan', source: 'Guard', obligation: 'return' }); save(current!); });
  expect(() => resolveObligation(config, 'loan', 'observed-resolved', '')).toThrow('source');
  resolveObligation(config, 'loan', 'handed-off', 'Accepted handoff receipt with new owner');
  expect(store.read()?.pending).toEqual([]);
  expect(resolveObligation(config, 'loan', 'handed-off', 'Accepted handoff receipt with new owner')).toMatchObject({ alreadyRecorded: true });
  expect(() => resolveObligation(config, 'absent', 'observed-resolved', 'receipt')).toThrow('not found');
});
