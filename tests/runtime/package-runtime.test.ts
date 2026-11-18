import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readlinkSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { stringify } from 'yaml';
import { runCli } from '../../src/cli/cli.js';
import { configuration } from '../fixtures/fixture.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';

vi.mock('node:child_process', async load => ({ ...await load<typeof import('node:child_process')>(), spawnSync: vi.fn() }));
const actual = await vi.importActual<typeof import('node:child_process')>('node:child_process');
let temp: ReturnType<typeof temporaryDirectory>;
let root: string;
let config: string;
const log = vi.fn();
const output = vi.fn();
const firstSha = 'a'.repeat(40);
const nextSha = 'b'.repeat(40);

beforeEach(() => {
  temp = temporaryDirectory('package-runtime-');
  root = join(temp.path, 'selected');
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
      runCli(args.slice(1), () => {});
      return { status: process.exitCode ?? 0, stdout: '' } as ReturnType<typeof spawnSync>;
    } finally { process.exitCode = exit; }
  });
});

afterEach(() => { vi.restoreAllMocks(); vi.clearAllMocks(); temp.remove(); });

function fixturePackage(sha: string, version: string | null = '0.1.0', name = 'i247') {
  const workspace = temporaryDirectory('archive-', temp.path);
  const content = join(workspace.path, 'package');
  mkdirSync(join(content, 'dist'), { recursive: true });
  cpSync('bin', join(content, 'bin'), { recursive: true, filter: path => !path.endsWith('/i247') });
  writeFileSync(join(content, 'dist/release.json'), JSON.stringify({ sha }));
  writeFileSync(join(content, 'package.json'), JSON.stringify({ name, version, type: 'module' }));
  const artifact = join(workspace.path, 'release.tgz');
  expect(actual.spawnSync('tar', ['-czf', artifact, 'package'], { cwd: workspace.path }).status).toBe(0);
  return artifact;
}

function update(artifact: string, sha = firstSha, digest = createHash('sha256').update(readFileSync(artifact)).digest('hex'), extra: string[] = []) {
  return runCli(['update', '--runtime', root, '--artifact', artifact, '--sha', sha, '--digest', digest, '--config', config, '--quiet', ...extra], output);
}

function version() {
  const result = actual.spawnSync(process.execPath, [join(root, 'bin/i247'), '--version'], { cwd: temp.path, encoding: 'utf8' });
  expect(result.status, result.stderr).toBe(0);
  return result.stdout.trim();
}

it('preserves the previous installed revision when the same pinned update is repeated', () => {
  update(fixturePackage(firstSha), firstSha, undefined, ['--format', 'json']);
  expect(JSON.parse(output.mock.lastCall![0])).toMatchObject({ status: 'verified', restartRequired: false, runtime: root });
  const initial = readlinkSync(join(root, 'current'));
  expect(existsSync(join(initial, '.git'))).toBe(false);
  expect(version()).toBe(firstSha);
  const next = fixturePackage(nextSha, '0.2.0');
  update(next, nextSha, undefined, ['--package-version', '0.2.0']);
  const active = readlinkSync(join(root, 'current'));
  expect(log).toHaveBeenCalledWith(expect.stringContaining('Restart any already-running i247 processes'));
  expect(readlinkSync(join(root, 'previous'))).toBe(initial);
  expect(version()).toBe(nextSha);
  const installed = readdirSync(root);
  update(next, nextSha, undefined, ['--package-version', '0.2.0', '--format', 'json']);
  expect(JSON.parse(output.mock.lastCall![0])).toMatchObject({ status: 'verified', restartRequired: false });
  expect(readlinkSync(join(root, 'current'))).toBe(active);
  expect(readlinkSync(join(root, 'previous'))).toBe(initial);
  expect(readdirSync(root)).toEqual(installed);
  expect(version()).toBe(nextSha);
  vi.mocked(spawnSync).mockClear();
  runCli(['rollback', '--runtime', root, '--format', 'json', '--quiet'], output);
  expect(JSON.parse(output.mock.lastCall![0])).toMatchObject({ status: 'verified', restartRequired: true });
  expect(spawnSync).not.toHaveBeenCalled();
  expect(readlinkSync(join(root, 'current'))).toBe(initial);
  expect(readlinkSync(join(root, 'previous'))).toBe(active);
  expect(version()).toBe(firstSha);
});

it('preserves the active release on unavailable, tampered, incompatible and malformed packages', () => {
  const good = fixturePackage(firstSha);
  update(good);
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

it('adopts a source-backed installation and can restore it with the same rollback', () => {
  const legacy = join(root, 'release-source');
  mkdirSync(join(legacy, 'bin'), { recursive: true });
  writeFileSync(join(legacy, 'bin/i247'), 'legacy launcher');
  symlinkSync('release-source', join(root, 'current'));
  update(fixturePackage(firstSha));
  expect(version()).toBe(firstSha);
  runCli(['rollback', '--runtime', root, '--quiet'], output);
  expect(readFileSync(join(root, 'bin/i247'), 'utf8')).toBe('legacy launcher');
});
