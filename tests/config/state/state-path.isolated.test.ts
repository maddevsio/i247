import { readTrackedConfig } from '../../../src/config/tracked-config.js';
import { stringify } from 'yaml';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { afterEach, expect, it, vi } from 'vitest';
import { primaryRoot, stateLocation } from '../../../src/config/state/state-path.js';
import { coreStore } from '../../../src/config/state/core-store.js';
import { configuration } from '../../fixtures/config-fixture.js';
import { directoryHealth } from '../../../src/state/directory-health.js';

vi.mock('node:child_process', () => ({ spawnSync: vi.fn(() => ({ status: 0 })) }));
const roots: string[] = [];
afterEach(() => { vi.clearAllMocks(); for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function repository() {
  const temp = mkdtempSync(join(tmpdir(), 'state-path-')); roots.push(temp);
  const primary = join(temp, 'primary');
  const gitdir = join(primary, '.git');
  mkdirSync(join(gitdir, 'worktrees', 'worker'), { recursive: true });
  writeFileSync(join(gitdir, 'worktrees', 'worker', 'commondir'), '../..\n');
  const worker = join(temp, 'worker'); mkdirSync(worker);
  writeFileSync(join(worker, '.git'), `gitdir: ${join(gitdir, 'worktrees', 'worker')}\n`);
  return { temp, primary, worker };
}

function workerConfiguration(root: string) {
  const config = configuration();
  config.root = root;
  config.state.directory = '.i247';
  return config;
}

it('shares one default primary installation across worktrees and isolates independent clones', () => {
  const { temp, primary, worker } = repository();
  const config = workerConfiguration(worker);
  expect(primaryRoot(worker)).toBe(primary);
  const fromWorker = coreStore(config); fromWorker.initialize();
  const fromPrimary = coreStore({ ...config, root: primary });
  expect(fromWorker.directory).toBe(join(primary, '.i247'));
  expect(fromWorker.read()?.installation.id).toBe(fromPrimary.read()?.installation.id);
  const clone = join(temp, 'clone'); mkdirSync(join(clone, '.git'), { recursive: true });
  const independent = coreStore({ ...config, root: clone }); independent.initialize();
  expect(independent.read()?.installation.id).not.toBe(fromPrimary.read()?.installation.id);
  expect(spawnSync).toHaveBeenCalledWith('git', ['-C', primary, 'check-ignore', '--quiet', '--', '.i247'], expect.anything());
});

it('resolves relative custom paths from the primary root and accepts dedicated absolute external storage', () => {
  const { temp, primary, worker } = repository();
  const config = workerConfiguration(worker);
  config.state.directory = '.state/custom';
  expect(stateLocation(config).directory).toBe(join(primary, '.state/custom'));
  config.state.directory = join(temp, 'external');
  coreStore(config).initialize();
  expect(coreStore(config).read()?.installation.directory).toBe(config.state.directory);
  config.state.directory = '../escape'; expect(() => stateLocation(config)).toThrow('dedicated');
  config.state.directory = primary; expect(() => stateLocation(config)).toThrow('ancestor');
});

it('refuses malformed Git worktree metadata and nonignored placement without initializing another store', () => {
  const { primary, worker } = repository();
  const config = workerConfiguration(worker);
  const unignored = { status: 1 } as ReturnType<typeof spawnSync>;
  vi.mocked(spawnSync).mockReturnValueOnce(unignored).mockReturnValueOnce(unignored);
  expect(() => coreStore(config).initialize()).toThrow('ignored');
  vi.mocked(spawnSync).mockReturnValueOnce(unignored).mockReturnValueOnce(unignored);
  expect(directoryHealth(config).violations.some(value => value.includes('must be ignored'))).toBe(true);
  writeFileSync(join(worker, '.git'), 'invalid marker');
  expect(() => primaryRoot(worker)).toThrow('metadata');
  expect(primaryRoot(primary)).toBe(primary);
  writeFileSync(join(worker, '.git'), `gitdir: ${join(primary, '.git', 'worktrees', 'worker')}\n`);
  writeFileSync(join(primary, '.git', 'worktrees', 'worker', 'commondir'), ' \n');
  expect(() => primaryRoot(worker)).toThrow('common directory missing');
});

it('refuses another selected config sharing defaults and supports its explicit independent directory', () => {
  const { temp, primary } = repository();
  const config = configuration(); config.root = primary; config.context = {}; config.state.directory = '.i247';
  for (const role of Object.values(config.roles)) role.context = [];
  const first = join(temp, 'first.yaml'), second = join(temp, 'second.yaml');
  writeFileSync(first, stringify(config)); writeFileSync(second, stringify(config));
  const selected = readTrackedConfig(first); const store = coreStore(selected); store.initialize();
  expect(() => coreStore(readTrackedConfig(second)).read()).toThrow('another installation');
  const independent = readTrackedConfig(second); independent.state.directory = join(temp, 'second-state');
  const separate = coreStore(independent); separate.initialize();
  expect(separate.read()?.installation.id).not.toBe(store.read()?.installation.id);
});

it('checks directory-only ignore rules before creating a clean state directory', () => {
  const { primary, worker } = repository();
  vi.mocked(spawnSync).mockReturnValueOnce({ status: 1 } as ReturnType<typeof spawnSync>);
  expect(stateLocation(workerConfiguration(worker), true).directory).toBe(join(primary, '.i247'));
  expect(spawnSync).toHaveBeenLastCalledWith('git', ['-C', primary, 'check-ignore', '--quiet', '--', '.i247/'], expect.anything());
});
