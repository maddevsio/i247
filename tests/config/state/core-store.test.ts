import { reconcileExternal, resolveObligation } from '../../../src/state/state-reconciliation.js';
import { registerGuard } from '../../../src/state/state-guards.js';
import { restoreState } from '../../../src/state/state-recovery.js';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { configuration } from '../../fixtures/config-fixture.js';
import { coreStore } from '../../../src/config/state/core-store.js';
import { directoryHealth } from '../../../src/state/directory-health.js';
import { registerBinding, resolveBinding } from '../../../src/config/state/bindings.js';
import { localHandovers } from '../../../src/state/local-handovers.js';
import { cleanState, resetState } from '../../../src/state/state-maintenance.js';
import { acceptConfiguration, adoptionReport } from '../../../src/config/state/config-adoption.js';
import { acquireLock } from '../../../src/platform/node-lock.js';

vi.mock('node:child_process', () => ({ spawnSync: vi.fn(() => ({ status: 1, stdout: '', stderr: '' })) }));

const roots: string[] = [];
afterEach(() => { vi.restoreAllMocks(); for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
function installation() {
  const temp = mkdtempSync(join(tmpdir(), 'i247-state-'));
  roots.push(temp);
  const config = configuration();
  config.root = join(temp, 'project'); mkdirSync(config.root);
  config.state.directory = join(temp, 'managed');
  const store = coreStore(config);
  return { temp, config, store };
}

it('initializes explicitly and serializes private atomic writes without losing STOP or obligations', () => {
  const { config, store } = installation();
  expect(store.read()).toBeUndefined();
  const first = store.initialize();
  expect(first.initialized).toBe(true);
  expect(store.initialize().state.installation.id).toBe(first.state.installation.id);
  expect(statSync(join(store.directory, 'state.json')).mode & 0o777).toBe(0o600);
  store.update((state, save) => { state!.stop = { active: true, source: 'OWNER' }; state!.pending = [{ id: 'loan', source: 'external', obligation: 'return loan' }]; save(state!); save(state!); });
  expect(store.read()?.pending).toHaveLength(1);
  const release = acquireLock(join(store.directory, 'writer.lock'))!;
  expect(() => store.update(() => {})).toThrow('writer'); release();
  expect(() => store.update(() => { throw new Error('interrupted'); })).toThrow('interrupted');
  expect(coreStore(config).read()?.stop?.active).toBe(true);
});

it('refuses corrupt, newer, foreign and symlinked state without replacing originals', () => {
  const { temp, config, store } = installation(); store.initialize();
  const path = join(store.directory, 'state.json');
  const original = readFileSync(path, 'utf8');
  writeFileSync(path, '{broken'); expect(() => store.read()).toThrow('Corrupt');
  expect(readFileSync(path, 'utf8')).toBe('{broken');
  writeFileSync(path, original.replace('"schemaVersion":1', '"schemaVersion":2')); expect(() => store.read()).toThrow('schema');
  writeFileSync(path, original);
  expect(() => coreStore({ ...config, id: 'foreign' }).read()).toThrow('mismatch');
  rmSync(path); symlinkSync(join(temp, 'outside'), path); expect(() => store.read()).toThrow('symlink');
});

it('resolves deliberate pins ahead of registered sessions with visible mismatches and no authority grant', () => {
  const { config, store } = installation(); store.initialize();
  config.scheduling = { command: ['t3'], alias: 'test', threads: {}, schedules: {} };
  expect(resolveBinding(config, 'coordinator')).toMatchObject({ provenance: 'unresolved', liveness: 'unknown' });
  registerBinding(config, 'coordinator', 'actual-thread', 'observed T3 readback');
  expect(resolveBinding(config, 'coordinator')).toMatchObject({ provenance: 'runtime-registered', threadId: 'actual-thread' });
  config.scheduling.threads.coordinator = 'deliberate-pin';
  expect(resolveBinding(config, 'coordinator')).toMatchObject({ provenance: 'config-pin', threadId: 'deliberate-pin', mismatch: true });
  expect(config.roles.coordinator.permissions).not.toContain('work.submit');
});

it('bounds latest local role/session checkpoints and preserves them across replacement processes', () => {
  const { config, store } = installation(); store.initialize(); config.state.maxHandovers = 1;
  const driver = localHandovers(config);
  const record = { role: 'coordinator', session: 'actual', recordedAt: new Date().toISOString(), text: 'STOP; loan remains outstanding' };
  driver.append(record); driver.append({ ...record, text: 'STOP; next checkpoint' });
  expect(localHandovers(config).read()).toHaveLength(1);
  expect(() => driver.append({ ...record, session: 'replacement' })).toThrow('bound');
  expect(store.read()?.handovers[JSON.stringify(['coordinator', 'actual'])].text).toContain('STOP');
});

it('reports health budgets and removes only schema-owned eligible data in explicit cleanup', () => {
  const { config, store } = installation(); store.initialize();
  mkdirSync(join(store.directory, 'observations'));
  writeFileSync(join(store.directory, 'observations', 'expired.json'), '{"expired":true}');
  writeFileSync(join(store.directory, 'observations', 'pending.json'), '{"expired":false}');
  writeFileSync(join(store.directory, 'foreign.txt'), 'unknown');
  const area = { name: 'observations', validate: (record: unknown) => typeof record === 'object' && record !== null, disposable: (record: unknown) => (record as { expired: boolean }).expired };
  const preview = cleanState(config, false, [area]);
  expect(preview.selected).toEqual(['observations/expired.json']);
  cleanState(config, true, [area]);
  expect(readFileSync(join(store.directory, 'foreign.txt'), 'utf8')).toBe('unknown');
  expect(readFileSync(join(store.directory, 'observations', 'pending.json'), 'utf8')).toContain('false');
  config.state.maxBytes = 1;
  expect(directoryHealth(config, [area]).violations).toContain('Total byte budget exceeded');
});

it('reports real consumer acceptance independently from desired values and unknown sessions', () => {
  const { config, store } = installation(); store.initialize();
  expect(adoptionReport(config).consumers.every(row => row.status === 'unknown')).toBe(true);
  acceptConfiguration(config, 'cli');
  expect(adoptionReport(config).consumers[0].status).toBe('accepted');
  config.ci.runners = 2;
  expect(adoptionReport(config).consumers[0].status).toBe('pending');
  expect(adoptionReport(config).consumers[1].status).toBe('unknown');
});

it('previews destructive losses and refuses absent/live guard evidence or external obligations', () => {
  const { config, store } = installation(); store.initialize();
  expect(resetState(config, 'all')).toMatchObject({ applied: false, selection: 'all' });
  expect(() => resetState(config, 'all', 'yes')).toThrow('Confirm');
  expect(() => resetState(config, 'all', `destroy:${config.id}:all`)).toThrow('unverified');
  store.update((state, save) => { state!.guards.writer = { pid: process.pid, source: 'verified guard', observedAt: new Date().toISOString() }; save(state!); });
  expect(() => resetState(config, 'all', `destroy:${config.id}:all`)).toThrow('Active');
});

it('resets only after observed guard death, snapshots losses and restores with fresh-evidence requirements', () => {
  const { config, store } = installation(); store.initialize();
  const originalKill = process.kill.bind(process);
  let alive = true;
  vi.spyOn(process, 'kill').mockImplementation((pid, signal) => {
    if (pid !== 112233) return originalKill(pid, signal);
    if (alive) return true;
    throw Object.assign(new Error('observed absent'), { code: 'ESRCH' });
  });
  registerGuard(config, 'scheduler-process', '112233', 'observed guard before controlled stop');
  store.update((state, save) => {
    state!.stop = { active: true, source: 'OWNER STOP' };
    state!.pending = [{ id: 'loan', source: 'guard', obligation: 'return external loan' }];
    save(state!);
  });
  alive = false;
  expect(() => resetState(config, 'all', `destroy:${config.id}:all`)).toThrow('obligations');
  resolveObligation(config, 'loan', 'observed-resolved', 'Verified Guard fulfilled receipt');
  reconcileExternal(config, 'external-obligations-reconciled', 'Observed no external pending work and returned guard loans');
  registerBinding(config, 'test-session', 'observed-thread', 'explicit T3 readback');
  acceptConfiguration(config, 'cli');
  const result = resetState(config, 'all', `destroy:${config.id}:all`);
  expect(result.applied).toBe(true);
  expect(store.read()).toMatchObject({ lifecycle: 'uninitialized', bindings: {}, stop: { active: true }, configuration: { accepted: {} } });
  restoreState(config, `${store.directory}.snapshot`, true);
  expect(store.read()?.bindings['test-session'].status).toBe('stale');
  expect(store.read()?.stop?.active).toBe(true);
  expect(adoptionReport(config).consumers[0].status).toBe('unknown');
  expect(restoreState(config, `${store.directory}.snapshot`, true)).toMatchObject({ alreadyRestored: true });
});

it('orders role/session checkpoints by their actual instants across ISO fractional formats', () => {
  const { config, store } = installation(); store.initialize();
  const handovers = localHandovers(config);
  const record = { role: 'coordinator', session: 'observed', recordedAt: '2026-11-10T12:00:00Z', text: 'Older checkpoint' };
  handovers.append(record);
  handovers.append({ ...record, recordedAt: '2026-11-10T12:00:00.010Z', text: 'STOP; external loan remains pending' });
  handovers.append({ ...record, recordedAt: '2026-11-10T11:59:59Z', text: 'Out-of-order historical context' });
  expect(handovers.read()).toMatchObject([{ text: 'STOP; external loan remains pending' }]);
  handovers.append({ ...record, session: 'second-observed' });
  config.state.maxHandovers = 1;
  expect(directoryHealth(config).violations).toContain('Handover record budget exceeded; checkpoints preserved until explicit reconciliation');
});

it('keeps one-file stores writable and preserves originals when the next core revision exceeds its budget', () => {
  const { config, store } = installation(); store.initialize(); config.state.maxFiles = 1;
  store.update((state, save) => { state!.stop = { active: true, source: 'OWNER STOP' }; save(state!); });
  const path = join(store.directory, 'state.json'), original = readFileSync(path, 'utf8');
  config.state.maxBytes = Buffer.byteLength(original) + 10;
  expect(() => store.update((state, save) => { state!.pending.push({ id: 'loan', source: 'observed', obligation: 'return '.repeat(100) }); save(state!); })).toThrow('byte budget');
  expect(readFileSync(path, 'utf8')).toBe(original);
  config.state.maxBytes = 100000;
  expect(store.read()?.stop?.active).toBe(true);
});

it('does not infer OWNER resume when an older or incomplete recovery record omits its hold', () => {
  const { store } = installation(); store.initialize();
  const path = join(store.directory, 'state.json');
  const record = JSON.parse(readFileSync(path, 'utf8')); delete record.recovery.hold;
  writeFileSync(path, JSON.stringify(record));
  expect(store.read()?.recovery.hold).toBe(true);
});

it('treats a constructor-named binding as explicit data rather than an inherited configuration pin', () => {
  const { config, store } = installation(); store.initialize();
  config.scheduling = { command: ['unused'], alias: 'test', threads: {}, schedules: {} };
  expect(resolveBinding(config, 'constructor')).toMatchObject({ provenance: 'unresolved', registered: null });
  registerBinding(config, 'constructor', 'actual-thread', 'Observed actual audience');
  expect(resolveBinding(config, 'constructor')).toMatchObject({ provenance: 'runtime-registered', threadId: 'actual-thread' });
  config.scheduling.threads['constructor'] = 'explicit-pin';
  expect(resolveBinding(config, 'constructor')).toMatchObject({ provenance: 'config-pin', threadId: 'explicit-pin', mismatch: true });
  expect(() => registerBinding(config, '__proto__', 'bad', 'source')).toThrow('Binding requires');
});

it.each(['bindings', 'guards', 'handovers', 'resolutions'])('rejects malformed %s metadata the parser would otherwise silently discard', field => {
  const { store } = installation(); store.initialize();
  const path = join(store.directory, 'state.json'), record = JSON.parse(readFileSync(path, 'utf8'));
  record[field] = JSON.parse('{"__proto__":{}}');
  record.stop = { active: true, source: 'OWNER STOP retained in original' };
  const original = JSON.stringify(record); writeFileSync(path, original);
  expect(() => store.read()).toThrow('Invalid managed state schema');
  expect(() => store.update((state, save) => save(state!))).toThrow('Invalid managed state schema');
  expect(readFileSync(path, 'utf8')).toBe(original);
});
