import { createHash } from 'node:crypto';
import { mkdirSync, rmSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { reconcileApplication } from '../../src/config/config-application.js';
import { parse, stringify } from 'yaml';
import { expect, it, vi } from 'vitest';
import { operationalScenario } from '../fixtures/operational-config-fixture.js';
import { coreStore } from '../../src/config/state/core-store.js';
import { readTrackedConfig } from '../../src/config/tracked-config.js';
import { resolveBinding } from '../../src/config/state/bindings.js';
import { migrateInstallation } from '../../src/state/state-migration.js';
import { acquireLock } from '../../src/platform/node-lock.js';
import { githubExec } from '../../src/github/github-process.js';

vi.mock('../../src/github/github-process.js', () => ({ githubExec: vi.fn() }));

it('imports legacy values and exact bindings before removing accidental pins, preserving original and STOP/pending', () => {
  const s = operationalScenario();
  s.config.scheduling = { command: ['t3'], alias: 'test', schedules: {}, threads: { coordinator: 'tracked-old' } };
  writeFileSync(s.file, stringify(s.config));
  writeFileSync(s.store, stringify({ 'ci.runners': 2, 'scheduling.threads': { coordinator: 'actual-thread' }, 'supervisor.threadId': 'super-thread', 'deliveryAuthority.threadId': 'delivery-thread' }));
  const store = coreStore(readTrackedConfig(s.file)); store.initialize();
  store.update((state, save) => { state!.stop = { active: true, source: 'OWNER' }; state!.pending.push({ id: 'loan', source: 'guard', obligation: 'return' }); save(state!); });
  const before = readFileSync(s.file, 'utf8');
  expect(migrateInstallation(s.file, false, 'adopt-runtime-bindings')).toMatchObject({ applied: false, operationalKeys: expect.arrayContaining(['ci.runners']) });
  expect(readFileSync(s.file, 'utf8')).toBe(before);
  migrateInstallation(s.file, true, 'adopt-runtime-bindings', true);
  const selected = readTrackedConfig(s.file);
  expect(selected.ci.runners).toBe(2);
  expect(selected.operational).toBeUndefined();
  expect(selected.scheduling?.threads).toEqual({});
  expect(resolveBinding(selected, 'coordinator')).toMatchObject({ threadId: 'actual-thread', provenance: 'runtime-registered' });
  expect(store.read()).toMatchObject({ stop: { active: true }, pending: [{ id: 'loan' }] });
  expect(readFileSync(`${s.file}.migration-original`, 'utf8')).toBe(before);
  expect(readFileSync(s.store, 'utf8')).not.toContain('thread');
  expect(readFileSync(s.store, 'utf8')).toContain('ci.runners: 2');
  selected.ci.runners = 3; writeFileSync(s.file, stringify(selected));
  migrateInstallation(s.file, true, 'adopt-runtime-bindings', true);
  expect(readTrackedConfig(s.file).ci.runners).toBe(3);
});

it('preserves deliberate pins by default and refuses uninitialized or conflicting binding imports', () => {
  const s = operationalScenario();
  expect(() => migrateInstallation(s.file, true, 'preserve-pins')).toThrow('Initialize');
  expect(existsSync(`${s.file}.migration-original`)).toBe(false);
  const store = coreStore(readTrackedConfig(s.file)); store.initialize();
  const unlock = acquireLock(`${s.file}.lock`)!;
  expect(() => migrateInstallation(s.file, true, 'preserve-pins')).toThrow('writer active'); unlock();
  expect(() => migrateInstallation(s.file, false, 'unsupported')).toThrow('explicit preserve-pins');
  migrateInstallation(s.file, true, 'preserve-pins');
  expect(readTrackedConfig(s.file).supervisor?.threadId).toBe(s.config.supervisor!.threadId);
  expect(store.read()?.bindings).toEqual({});
  expect(() => migrateInstallation(s.file, true, 'preserve-pins', true)).toThrow('adopt-runtime');
  store.update((state, save) => { state!.bindings.supervision = { threadId: 'different', status: 'registered', source: 'readback', observedAt: new Date().toISOString() }; save(state!); });
  expect(() => migrateInstallation(s.file, true, 'adopt-runtime-bindings')).toThrow('conflict');
  expect(readTrackedConfig(s.file).supervisor?.threadId).toBe(s.config.supervisor!.threadId);
  store.update((state, save) => { state!.bindings.supervision.threadId = s.config.supervisor!.threadId!; state!.bindings.supervision.status = 'stale'; save(state!); });
  expect(() => migrateInstallation(s.file, true, 'adopt-runtime-bindings')).toThrow('readback mismatch');
  const backup = `${s.file}.migration-original`, original = readFileSync(backup, 'utf8');
  writeFileSync(backup, stringify({ ...parse(original), id: 'foreign' }));
  expect(() => migrateInstallation(s.file, false, 'preserve-pins')).toThrow('identity mismatch'); writeFileSync(backup, original);
  store.update((state, save) => { state!.migration = []; save(state!); });
  expect(() => migrateInstallation(s.file, false, 'preserve-pins')).toThrow('receipt absent');
});

it('persists cutover and a pending receipt before external deletion and resumes with verified readback', () => {
  const s = operationalScenario('github-variables');
  const variables: Record<string, string> = { I247_SUPERVISOR_THREADID: '"actual-supervisor"', I247_CI_RUNNERS: '2' };
  let failDelete = true, remove = false;
  vi.mocked(githubExec).mockImplementation((_command, args) => {
    if (args.includes('DELETE')) {
      expect(readTrackedConfig(s.file).operational).toBeUndefined();
      expect(coreStore(readTrackedConfig(s.file)).read()?.pending).toHaveLength(1);
      if (failDelete) throw new Error('network interrupted');
      if (remove) delete variables[String(args[1]).split('/').at(-1)!];
      return '';
    }
    return Object.entries(variables).map(([name, value]) => JSON.stringify({ name, value })).join('\n');
  });
  const store = coreStore(readTrackedConfig(s.file)); store.initialize();
  expect(() => migrateInstallation(s.file, true, 'adopt-runtime-bindings', true)).toThrow('unavailable');
  expect(store.read()?.pending).toHaveLength(1);
  expect(resolveBinding(readTrackedConfig(s.file), 'supervision').threadId).toBe('actual-supervisor');
  failDelete = false;
  expect(() => migrateInstallation(s.file, true, 'adopt-runtime-bindings', true)).toThrow('deletion readback unverified');
  expect(store.read()?.pending).toHaveLength(1);
  remove = true;
  migrateInstallation(s.file, true, 'adopt-runtime-bindings', true);
  expect(variables).toEqual({ I247_CI_RUNNERS: '2' });
  expect(store.read()?.pending).toEqual([]);
});

it('imports pending application receipts from their owning legacy store and refuses an overlapping legacy writer', () => {
  const s = operationalScenario(); s.config.root = join(s.temp.path, 'project'); mkdirSync(s.config.root); s.config.context = {};
  for (const role of Object.values(s.config.roles)) role.context = [];
  writeFileSync(s.file, stringify(s.config));
  const store = coreStore(readTrackedConfig(s.file)); store.initialize();
  const key = createHash('sha256').update(JSON.stringify([resolve(s.file), s.config.id])).digest('hex');
  const directory = join(s.config.root, '.state', 'config-application'); mkdirSync(directory, { recursive: true });
  const path = join(directory, `${key}.json`);
  const application = reconcileApplication(s.config);
  writeFileSync(path, JSON.stringify(application)); mkdirSync(`${path}.lock`);
  expect(() => migrateInstallation(s.file, true, 'preserve-pins')).toThrow('Legacy application writer');
  expect(store.read()?.application).toBeUndefined();
  rmSync(`${path}.lock`, { recursive: true });
  rmSync(path); mkdirSync(path);
  expect(() => migrateInstallation(s.file, false, 'preserve-pins')).toThrow('regular file'); rmSync(path, { recursive: true });
  writeFileSync(path, JSON.stringify(application));
  const budget = s.config.state.maxAreaBytes; s.config.state.maxAreaBytes = 1; writeFileSync(s.file, stringify(s.config));
  expect(() => migrateInstallation(s.file, false, 'preserve-pins')).toThrow('area budget');
  s.config.state.maxAreaBytes = budget; writeFileSync(s.file, stringify(s.config));
  store.update((state, save) => { state!.application = { ...application, pending: [] }; save(state!); });
  expect(() => migrateInstallation(s.file, true, 'preserve-pins')).toThrow('receipts differ');
  store.update((state, save) => { delete state!.application; save(state!); });
  migrateInstallation(s.file, true, 'preserve-pins');
  expect(store.read()?.application).toEqual(application);
  expect(readFileSync(path, 'utf8')).toBe(JSON.stringify(application));
  expect(store.read()?.application?.pending).toHaveLength(1);
});

it('keeps relative desired paths when migrating one consumer configuration', () => {
  const s = operationalScenario();
  mkdirSync(join(s.temp.path, 'project')); s.config.root = 'project'; s.config.context = {};
  for (const role of Object.values(s.config.roles)) role.context = [];
  delete s.config.operational; delete s.config.supervisor; delete s.config.deliveryAuthority; delete s.config.scheduling;
  s.config.capacitySource = { command: ['observer'], cwd: 'project', cacheFile: 'cache/capacity.json' };
  writeFileSync(s.file, stringify(s.config));
  const before = readTrackedConfig(s.file); coreStore(before).initialize();
  migrateInstallation(s.file, true, 'adopt-runtime-bindings', true);
  expect(migrateInstallation(s.file, false, 'preserve-pins').bindings).toEqual([]);
  const raw = parse(readFileSync(s.file, 'utf8'));
  expect(raw.root).toBe('project');
  expect(raw.capacitySource).toEqual({ command: ['observer'], cwd: 'project', cacheFile: 'cache/capacity.json' });
  expect(readTrackedConfig(s.file).root).toBe(before.root);
});

it('preserves conflicting legacy application receipts from worktrees of the same installation', () => {
  const s = operationalScenario(), primary = join(s.temp.path, 'primary'), worker = join(s.temp.path, 'worker');
  mkdirSync(join(primary, '.git', 'worktrees', 'worker'), { recursive: true }); mkdirSync(worker);
  writeFileSync(join(primary, '.git', 'worktrees', 'worker', 'commondir'), '../..\n');
  writeFileSync(join(worker, '.git'), `gitdir: ${join(primary, '.git', 'worktrees', 'worker')}\n`);
  s.config.root = worker; s.config.context = {};
  for (const role of Object.values(s.config.roles)) role.context = [];
  writeFileSync(s.file, stringify(s.config));
  const key = createHash('sha256').update(JSON.stringify([resolve(s.file), s.config.id])).digest('hex');
  const application = reconcileApplication(s.config), originals: [string, string][] = [];
  for (const root of [worker, primary]) {
    const directory = join(root, '.state', 'config-application'); mkdirSync(directory, { recursive: true });
    const path = join(directory, `${key}.json`), text = JSON.stringify(root === worker ? application : { ...application, pending: [] });
    writeFileSync(path, text); originals.push([path, text]);
  }
  expect(() => migrateInstallation(s.file, false, 'preserve-pins')).toThrow('Conflicting primary/worktree application receipts');
  for (const [path, text] of originals) expect(readFileSync(path, 'utf8')).toBe(text);
});
