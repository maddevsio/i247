import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, readlinkSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { stringify } from 'yaml';
import { runCli } from '../../src/cli/cli.js';
import { cliInput } from '../../src/cli/cli-input.js';
import { runConfigCli } from '../../src/cli/config-cli.js';
import { nodeEnvironment } from '../../src/runtime/cli-command.js';
import { managementKey, recordManagementRun, recordWorkflowAssignment, stopManagement } from '../../src/runtime/management-state.js';
import { configuration } from '../fixtures/fixture.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { selectPriorWorkflowSchema } from '../config/state/fixtures/prior-workflow-schema.js';

vi.mock('node:child_process', async load => ({ ...await load<typeof import('node:child_process')>(), spawnSync: vi.fn() }));
const actual = await vi.importActual<typeof import('node:child_process')>('node:child_process');
let temp: ReturnType<typeof temporaryDirectory>;
let root: string;
let config: string;
const log = vi.fn();
const output = vi.fn<(text: string) => void>();
const firstSha = 'a'.repeat(40);
const nextSha = 'b'.repeat(40);

beforeEach(() => {
  temp = temporaryDirectory('package-runtime-');
  root = join(temp.path, 'selected');
  vi.stubEnv('T3CODE_HOME', join(temp.path, 't3-home'));
  config = join(temp.path, 'factory.yaml');
  writeFileSync(config, stringify(configuration()));
  log.mockClear();
  output.mockClear();
  vi.spyOn(process.stderr, 'write').mockImplementation(log);
  vi.spyOn(process.stdout, 'write').mockImplementation(log);
  vi.mocked(spawnSync).mockImplementation((command, args, options) => {
    if (args?.at(-1) !== 'check') return actual.spawnSync(command, args, options);
    // The built child is represented by the same CLI and config-check implementation.
    const exit = process.exitCode;
    try {
      expect(runConfigCli(cliInput([...args], () => {}, true))).toBeUndefined();
      return { status: process.exitCode ?? 0, stdout: '' } as ReturnType<typeof spawnSync>;
    } finally { process.exitCode = exit; }
  });
});

afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); vi.clearAllMocks(); temp.remove(); });

const builtEntry = `await import(${JSON.stringify(pathToFileURL(join(process.cwd(), 'dist/main.js')).href)});\n`;
// Only A's installed launcher omits the receipt, at the older filesystem boundary.
const legacyEntry = `
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const write = fs.writeFileSync;
fs.writeFileSync = (path, ...args) => {
  if (!String(path).endsWith('/.package-digest')) write(path, ...args);
};
syncBuiltinESMExports();
${builtEntry}`;

function fixturePackage(sha: string, version: string | null = '0.1.0', name = 'i247', entry = builtEntry, mode = 0o755) {
  const workspace = temporaryDirectory('archive-', temp.path);
  const content = join(workspace.path, 'package');
  mkdirSync(join(content, 'dist'), { recursive: true });
  cpSync('workflows', join(content, 'workflows'), { recursive: true });
  cpSync('bin', join(content, 'bin'), { recursive: true, filter: path => !path.endsWith('/i247') });
  chmodSync(join(content, 'bin/i247.mjs'), mode);
  writeFileSync(join(content, 'dist/release.json'), JSON.stringify({ sha }));
  writeFileSync(join(content, 'dist/main.js'), entry);
  if (entry === builtEntry) {
    mkdirSync(join(content, 'dist/runtime'));
    const migration = 'dist/runtime/prepare-runtime-state-main.js';
    writeFileSync(join(content, migration), `await import(${JSON.stringify(pathToFileURL(join(process.cwd(), migration)).href)});\n`);
  }
  writeFileSync(join(content, 'package.json'), JSON.stringify({ name, version, type: 'module' }));
  const artifact = join(workspace.path, 'release.tgz');
  expect(actual.spawnSync('tar', ['-czf', artifact, 'package'], { cwd: workspace.path }).status).toBe(0);
  return artifact;
}

function updateArgs(artifact: string, sha: string, digest = createHash('sha256').update(readFileSync(artifact)).digest('hex'), extra: string[] = []) {
  return ['update', '--runtime', root, '--artifact', artifact, '--sha', sha, '--digest', digest, '--config', config, '--quiet', ...extra];
}

function update(artifact: string, sha = firstSha, digest?: string, extra: string[] = []) {
  return runCli(updateArgs(artifact, sha, digest, extra), output);
}

function launch(command: string, args: string[]) {
  return actual.spawnSync(command, args, { cwd: temp.path, encoding: 'utf8', env: nodeEnvironment(), timeout: 15000 });
}

function installed(...args: string[]) {
  const result = launch(join(root, 'bin/i247'), args);
  expect(result.status, result.stderr).toBe(0);
  return result;
}

function version() { return installed('--version').stdout.trim(); }

it('preserves A when its installed launcher upgrades to B and B repeats the update', async () => {
  const first = fixturePackage(firstSha, '0.1.0', 'i247', legacyEntry);
  await update(first, firstSha, undefined, ['--format', 'json']);
  expect(JSON.parse(output.mock.lastCall![0])).toMatchObject({ status: 'verified', restartRequired: false, runtime: root });
  const initial = readlinkSync(join(root, 'current'));
  expect(existsSync(join(initial, '.git'))).toBe(false);
  expect(version()).toBe(firstSha);
  await update(first, firstSha, undefined, ['--format', 'json']);
  expect(JSON.parse(output.mock.lastCall![0])).toMatchObject({ restartRequired: false });
  const next = fixturePackage(nextSha, '0.2.0');
  const nextArgs = updateArgs(next, nextSha, undefined, ['--package-version', '0.2.0', '--format', 'json']);
  expect(JSON.parse(installed(...nextArgs).stdout)).toMatchObject({ status: 'verified', restartRequired: true });
  const active = readlinkSync(join(root, 'current'));
  expect(existsSync(join(active, '.package-digest'))).toBe(false);
  expect(readlinkSync(join(root, 'previous'))).toBe(initial);
  expect(version()).toBe(nextSha);
  const releases = readdirSync(root);
  expect(JSON.parse(installed(...nextArgs).stdout)).toMatchObject({ status: 'verified', restartRequired: false });
  // Also exercise the same fallback through the instrumented CLI.
  await runCli(nextArgs, output);
  expect(JSON.parse(output.mock.lastCall![0])).toMatchObject({ status: 'verified', restartRequired: false });
  expect(readlinkSync(join(root, 'current'))).toBe(active);
  expect(readlinkSync(join(root, 'previous'))).toBe(initial);
  expect(readdirSync(root)).toEqual(releases);
  expect(version()).toBe(nextSha);
  const executable = join(active, 'bin/i247.mjs');
  const stable = join(root, 'bin/i247');
  chmodSync(executable, 0o644);
  expect(launch(stable, ['--version']).error).toMatchObject({ code: 'EACCES' });
  const brokenRepeat = launch(process.execPath, [stable, ...nextArgs]);
  expect(brokenRepeat).toMatchObject({ status: 2, stdout: '', stderr: asymmetric.stringContaining('Package launcher could not execute') });
  expect(() => runCli(nextArgs, output)).toThrow('Package launcher could not execute');
  expect(readlinkSync(join(root, 'current'))).toBe(active);
  expect(readlinkSync(join(root, 'previous'))).toBe(initial);
  expect(readdirSync(root)).toEqual(releases);
  chmodSync(executable, 0o755);
  const rollback = installed('rollback', '--runtime', root, '--format', 'json', '--quiet');
  expect(JSON.parse(rollback.stdout)).toMatchObject({ status: 'verified', restartRequired: true });
  expect(readlinkSync(join(root, 'current'))).toBe(initial);
  expect(readlinkSync(join(root, 'previous'))).toBe(active);
  expect(version()).toBe(firstSha);
}, 30000);

it('refuses a pinned non-executable launcher and preserves the working runtime', async () => {
  await update(fixturePackage(firstSha));
  await update(fixturePackage(nextSha), nextSha);
  const current = readlinkSync(join(root, 'current'));
  const previous = readlinkSync(join(root, 'previous'));
  const releases = readdirSync(root);
  const archive = fixturePackage(nextSha, '0.1.0', 'i247', builtEntry, 0o644);
  const args = updateArgs(archive, nextSha, undefined, ['--format', 'json']);
  expect(launch(join(root, 'bin/i247'), args)).toMatchObject({
    status: 2, stdout: '', stderr: asymmetric.stringContaining('Package launcher could not execute'),
  });
  expect(() => runCli(args, output)).toThrow('Package launcher could not execute');
  expect(readlinkSync(join(root, 'current'))).toBe(current);
  expect(readlinkSync(join(root, 'previous'))).toBe(previous);
  expect(readdirSync(root)).toEqual(releases);
  expect(version()).toBe(nextSha);
});

it('preserves the active release on unavailable, tampered, incompatible and malformed packages', async () => {
  const good = fixturePackage(firstSha);
  await update(good);
  const previous = readdirSync(root);
  const digest = 'e'.repeat(64);
  const malformed = join(temp.path, 'malformed.tgz');
  writeFileSync(malformed, 'broken archive');
  expect(() => update(join(temp.path, 'expired.tgz'), firstSha, digest)).toThrow('Local release package unavailable');
  expect(() => update(temp.path, firstSha, digest)).toThrow('EISDIR');
  expect(() => update(good, 'short')).toThrow('requires a full source SHA');
  expect(() => update(good, firstSha, 'x'.repeat(64))).toThrow('requires a full source SHA');
  expect(() => update(good, firstSha, digest)).toThrow('SHA-256 digest mismatch');
  expect(() => update(malformed)).toThrow('Runtime command failed: tar');
  expect(() => update(fixturePackage(nextSha, '0.2.0', 'different'))).toThrow('Package name or version');
  expect(() => update(fixturePackage(firstSha, null))).toThrow('Package name or version');
  expect(() => update(good, firstSha, undefined, ['--package-version', '0.2.0'])).toThrow('Package name or version');
  expect(() => update(good, nextSha)).toThrow('does not match the pinned revision');
  writeFileSync(config, 'unexpected: true\n');
  expect(() => update(good)).toThrow('could not validate configuration');
  expect(() => runCli(['rollback', '--runtime', root, '--quiet'], output)).toThrow('No previous runtime');
  expect(readdirSync(root)).toEqual(previous);
  expect(version()).toBe(firstSha);
});

it('requires an installation directory and configuration before opening an artifact', () => {
  const updateArgs = ['update', '--artifact', 'absent.tgz', '--sha', firstSha, '--digest', 'e'.repeat(64)];
  expect(() => runCli([...updateArgs, '--runtime', root], output)).toThrow('update also requires --config');
  expect(() => runCli(['rollback'], output)).toThrow('schema-valid input');
  expect(existsSync(root)).toBe(false);
});

it('builds the selected revision without project checks and installs through the package path', async () => {
  const artifact = fixturePackage(firstSha);
  const run = vi.mocked(spawnSync).getMockImplementation()!;
  const commands: string[][] = [];
  const ref = ['update', '--runtime', root, '--config', config, '--ref', 'origin/topic', '--quiet'];
  expect(() => runCli([...ref, '--artifact', artifact], output)).toThrow('either --ref or the artifact pins');
  expect(existsSync(root)).toBe(false);
  let produceArchive = false;
  let fetchStatus = 0;
  vi.mocked(spawnSync).mockImplementation((command, args, options) => {
    if (command === 'git' || args?.includes('npm')) {
      const argv = [...args!];
      commands.push(argv);
      if (argv[0] === 'fetch') return { status: fetchStatus, stdout: '' } as ReturnType<typeof spawnSync>;
      if (argv[0] === 'rev-parse') return { status: 0, stdout: firstSha } as ReturnType<typeof spawnSync>;
      if (argv.includes('pack') && produceArchive) cpSync(artifact, join(argv.at(-1)!, 'i247.tgz'));
      return { status: 0, stdout: '' } as ReturnType<typeof spawnSync>;
    }
    return run(command, args, options);
  });
  expect(() => runCli(ref, output)).toThrow('did not produce one i247 package');
  expect(existsSync(root)).toBe(false);
  expect(existsSync(commands.at(-1)!.at(-1)!)).toBe(false);
  commands.length = 0;
  produceArchive = true;
  await runCli(ref, output);
  expect(commands.map(argv => argv.includes('npm') ? argv[argv.indexOf('npm') + 1] : argv[0])).toEqual(['rev-parse', 'clone', 'checkout', 'ci', 'pack']);
  expect(commands[0]).toEqual(['rev-parse', '--verify', '--end-of-options', 'origin/topic^{commit}']);
  expect(commands[2]).toEqual(['checkout', '--detach', firstSha]);
  expect(version()).toBe(firstSha);
  expect(existsSync(join(root, 'current', '.verified-runtime.json'))).toBe(false);
  expect(existsSync(commands.at(-1)!.at(-1)!)).toBe(false);
  const repository = 'https://example.invalid/i247.git';
  const remote = [...ref.slice(0, -3), '--repo', repository];
  fetchStatus = 1;
  expect(() => runCli([...remote, '--ref', 'topic', '--quiet'], output)).toThrow('Runtime command failed: git fetch');
  expect(version()).toBe(firstSha);
  fetchStatus = 0;
  for (const selector of ['topic', firstSha]) {
    commands.length = 0;
    await runCli([...remote, '--ref', selector, '--quiet'], output);
    expect(commands.slice(0, 5).map(argv => argv.slice(0, -1))).toEqual([
      ['init', '--quiet'],
      ['check-ref-format', '--allow-onelevel'],
      ['fetch', '--no-tags', '--depth=1', '--', repository],
      ['rev-parse', '--verify'],
      ['checkout', '--detach'],
    ]);
    expect(commands[2].at(-1)).toBe(selector);
    expect(commands[3].at(-1)).toBe('FETCH_HEAD^{commit}');
    expect(commands[4].at(-1)).toBe(firstSha);
    expect(version()).toBe(firstSha);
  }
}, 15_000);

it('adopts a source-backed installation and can restore it with the same rollback', async () => {
  const legacy = join(root, 'release-source');
  mkdirSync(join(legacy, 'bin'), { recursive: true });
  writeFileSync(join(legacy, 'bin/i247'), 'legacy launcher');
  symlinkSync('release-source', join(root, 'current'));
  await update(fixturePackage(firstSha));
  expect(version()).toBe(firstSha);
  await runCli(['rollback', '--runtime', root, '--quiet'], output);
  expect(readFileSync(join(root, 'bin/i247'), 'utf8')).toBe('legacy launcher');
});

function selectWorkflowInstallation() {
  const selected = configuration();
  selected.state.directory = join(temp.path, 'workflow-state');
  selected.t3 = { environmentId: 'fixture', management: { ref: 'i247-management', params: { project: 'fixture' } } };
  writeFileSync(config, stringify(selected));
  return { selected, sqlite: join(selected.state.directory, 'workflow.sqlite') };
}

it('creates workflow SQLite on update and on the already-active artifact path', async () => {
  const { sqlite } = selectWorkflowInstallation();
  const artifact = fixturePackage(firstSha);
  expect(existsSync(sqlite)).toBe(false);
  await update(artifact);
  const current = readlinkSync(join(root, 'current'));
  const mounted = join(temp.path, 't3-home/workflows/i247-management.19.ts');
  const workflow = readFileSync('workflows/management.ts', 'utf8');
  expect(readFileSync(mounted, 'utf8')).toBe(workflow);
  writeFileSync(mounted, 'different deployed workflow');
  expect(() => update(fixturePackage(nextSha), nextSha)).toThrow('Installed workflow differs');
  expect(readlinkSync(join(root, 'current'))).toBe(current);
  writeFileSync(mounted, workflow);
  expect(existsSync(join(current, 'tests'))).toBe(false);
  expect(existsSync(join(current, '.verified-runtime.json'))).toBe(false);
  expect(existsSync(sqlite)).toBe(true);
  rmSync(sqlite);
  await update(artifact);
  expect(existsSync(sqlite)).toBe(true);
  expect(readlinkSync(join(root, 'current'))).toBe(current);
});

it('retains workflow rows and retries activation after a failed current switch', async () => {
  const { selected, sqlite } = selectWorkflowInstallation();
  await update(fixturePackage(firstSha, '0.1.0', 'i247', legacyEntry));
  const current = readlinkSync(join(root, 'current'));
  const key = managementKey(config);
  await recordManagementRun(selected, key, () => ({ runId: 'retained', workflow: 'i247-management', status: 'running' }));
  await recordWorkflowAssignment(selected, key, 878, () => 'approved');
  await stopManagement(selected, key);
  const database = new (process.getBuiltinModule('node:sqlite').DatabaseSync)(sqlite);
  try {
    const t3 = join(temp.path, 't3');
    const observeRun = (status: string) => {
      const observed = { run: { runId: 'retained', workflow: 'i247-management', parentRunId: null, status }, steps: [] };
      writeFileSync(t3, `#!/usr/bin/env node\nconsole.log(${JSON.stringify(JSON.stringify(observed))});\n`, { mode: 0o755 });
    };
    vi.stubEnv('PATH', temp.path + delimiter + process.env.PATH);
    observeRun('waiting');
    selectPriorWorkflowSchema(database, 0);
    const artifact = fixturePackage(nextSha);
    const reapply = () => update(artifact, nextSha);
    expect(reapply).toThrow('must reach a terminal state before this SQLite upgrade');
    expect(database.prepare('PRAGMA user_version').get()).toMatchObject({ user_version: 0 });
    expect(readlinkSync(join(root, 'current'))).toBe(current);
    observeRun('stopped');
    database.exec('CREATE TABLE unrelated (id INTEGER)');
    expect(reapply).toThrow('Workflow SQLite migration failed');
    expect(database.prepare('PRAGMA user_version').get()).toMatchObject({ user_version: 0 });
    expect(readlinkSync(join(root, 'current'))).toBe(current);
    database.exec('DROP TABLE unrelated');
    const blocked = join(root, 'current.pending');
    mkdirSync(blocked);
    expect(reapply).toThrow('current.pending');
    expect(database.prepare('PRAGMA user_version').get()).toMatchObject({ user_version: 1 });
    expect(database.prepare('SELECT revision FROM workflow_schema').get()).toEqual({ revision: 7 });
    expect(readlinkSync(join(root, 'current'))).toBe(current);
    rmSync(blocked, { recursive: true });
    await reapply();
    expect(version()).toBe(nextSha);
    expect(database.prepare('SELECT run FROM management_run').get()).toMatchObject({ run: 'retained' });
    expect(database.prepare('SELECT issue, requirements FROM workflow_assignment').get()).toMatchObject({ issue: 878, requirements: 'approved' });
    expect(database.prepare('SELECT stopped FROM management_stop').get()).toMatchObject({ stopped: 1 });
    const upgraded = readlinkSync(join(root, 'current'));
    expect(() => runCli(['rollback', '--runtime', root, '--quiet'], output)).toThrow('predates the active exact-CI decision policy');
    expect(readlinkSync(join(root, 'current'))).toBe(upgraded);
    expect(readlinkSync(join(root, 'previous'))).toBe(current);
    const compatible = 'c'.repeat(40);
    await update(fixturePackage(compatible), compatible);
    await runCli(['rollback', '--runtime', root, '--quiet'], output);
    expect(readlinkSync(join(root, 'current'))).toBe(upgraded);
  } finally { database.close(); }
}, 15_000);
