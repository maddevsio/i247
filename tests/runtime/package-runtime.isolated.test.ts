import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readlinkSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { stringify } from 'yaml';
import { runCli } from '../../src/cli/cli.js';
import { cliInput } from '../../src/cli/input.js';
import { runConfigCli } from '../../src/cli/config-cli.js';
import { nodeEnvironment } from '../../src/runtime/cli-command.js';
import { configuration } from '../fixtures/fixture.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';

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
      let stdout = '';
      expect(runConfigCli(cliInput([...args], text => { stdout += text; }, true))).toBeUndefined();
      return { status: process.exitCode ?? 0, stdout } as ReturnType<typeof spawnSync>;
    } finally { process.exitCode = exit; }
  });
});

afterEach(() => { vi.restoreAllMocks(); vi.clearAllMocks(); temp.remove(); });

const builtEntry = `await import(${JSON.stringify(pathToFileURL(join(process.cwd(), 'dist/main.js')).href)});\n`;
// Only A's installed launcher omits the receipts, at the older filesystem boundary.
const legacyEntry = `
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const write = fs.writeFileSync;
fs.writeFileSync = (path, ...args) => {
  if (!['/.package-digest', '/.package-identity.json'].some(receipt => String(path).endsWith(receipt))) write(path, ...args);
};
syncBuiltinESMExports();
${builtEntry}`;

function fixturePackage(sha: string, version: string | null = '0.1.0', name = 'i247', entry = builtEntry, mode = 0o755) {
  const workspace = temporaryDirectory('archive-', temp.path);
  const content = join(workspace.path, 'package');
  mkdirSync(join(content, 'dist'), { recursive: true });
  mkdirSync(join(content, 'dist/runtime'));
  copyFileSync('src/runtime/version-info.mjs', join(content, 'dist/runtime/version-info.mjs'));
  cpSync('bin', join(content, 'bin'), { recursive: true, filter: path => !path.endsWith('/i247') });
  cpSync('scripts/build', join(content, 'scripts/build'), { recursive: true });
  chmodSync(join(content, 'bin/i247.mjs'), mode);
  writeFileSync(join(content, 'dist/release.json'), JSON.stringify({ sha }));
  writeFileSync(join(content, 'dist/main.js'), entry);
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
  vi.mocked(spawnSync).mockClear();
  await runCli(nextArgs, output);
  expect(vi.mocked(spawnSync).mock.calls.filter(([, args]) => args?.at(-1) === 'check')).toHaveLength(1);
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
  expect(brokenRepeat).toMatchObject({ status: 2, stdout: asymmetric.stringContaining('"status":"refused"'), stderr: asymmetric.stringContaining('Package launcher could not execute') });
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
  const transport = vi.mocked(spawnSync).getMockImplementation()!;
  vi.mocked(spawnSync).mockImplementation((command, args, options) => args?.at(-1) === 'check'
    ? actual.spawnSync(process.execPath, ['-e', 'process.exit(2)'], { stdio: 'ignore', encoding: 'utf8' })
    : transport(command, args, options));
  expect(() => update(fixturePackage(nextSha, '0.2.1'), nextSha)).toThrow('could not validate configuration');
  vi.mocked(spawnSync).mockImplementation(transport);
  const archive = fixturePackage(nextSha, '0.1.0', 'i247', builtEntry, 0o644);
  const args = updateArgs(archive, nextSha, undefined, ['--format', 'json']);
  expect(launch(join(root, 'bin/i247'), args)).toMatchObject({
    status: 2, stdout: asymmetric.stringContaining('"status":"refused"'), stderr: asymmetric.stringContaining('Package launcher could not execute'),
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
  expect(() => update(good)).toThrow(/could not validate configuration.*unexpected.*expected:/u);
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

it.each(['success', 'wrong-checkout', 'missing-archive'] as const)('uses pinned source to build the client artifact: %s', async scenario => {
  const artifact = fixturePackage(firstSha);
  const repo = '/trusted/i247';
  const transport = vi.mocked(spawnSync).getMockImplementation()!;
  let checkout = '';
  vi.mocked(spawnSync).mockImplementation((command, args, options) => {
    if (command === 'git') {
      if (args?.[0] === 'clone') {
        expect(args).toContain(scenario === 'success' ? process.cwd() : repo);
        checkout = args.at(-1)!;
        mkdirSync(checkout);
      } else if (args?.[0] === 'checkout') {
        expect(args).toEqual(['checkout', '--detach', firstSha]);
      }
      return { status: 0, stdout: scenario === 'wrong-checkout' ? nextSha : firstSha } as ReturnType<typeof spawnSync>;
    }
    if (args?.includes('ci')) return { status: 0, stdout: '' } as ReturnType<typeof spawnSync>;
    const destination = args?.indexOf('--pack-destination') ?? -1;
    if (destination >= 0) {
      if (scenario !== 'missing-archive') copyFileSync(artifact, join(args![destination + 1], 'i247.tgz'));
      return { status: 0, stdout: '' } as ReturnType<typeof spawnSync>;
    }
    return transport(command, args, options);
  });
  const args = ['update', '--runtime', root, '--config', config, '--ref', firstSha, ...(scenario === 'success' ? [] : ['--repo', repo])];
  if (scenario === 'success') {
    await runCli(args, output);
    expect(version()).toBe(firstSha);
  } else {
    expect(() => runCli(args, output)).toThrow(scenario === 'wrong-checkout' ? 'differs from the pinned revision' : 'Expected one npm archive');
    expect(existsSync(join(root, 'current'))).toBe(false);
  }
  expect(existsSync(checkout)).toBe(false);
});

it('refuses mutable source refs and mixed source and artifact pins', () => {
  const args = ['update', '--runtime', root, '--config', config, '--ref'];
  expect(() => runCli([...args, 'origin/main'], output)).toThrow('full commit SHA');
  expect(() => runCli([...args, firstSha, '--artifact', 'release.tgz'], output)).toThrow('either --ref');
});

const publishedVersion = '0.2.0';
const publishedTag = `v${publishedVersion}`;
const releaseNotes = `https://github.com/maddevsio/i247/releases/tag/${publishedTag}`;

function publishedArgs(selector: string) {
  return ['update', '--runtime', root, '--config', config, '--release', selector, '--format', 'json', '--quiet'];
}

function mockPublishedRelease(archive: string, scenario = 'valid') {
  const transport = vi.mocked(spawnSync).getMockImplementation()!;
  const sha256 = createHash('sha256').update(readFileSync(archive)).digest('hex');
  const body = `Source SHA: ${nextSha}\n\nRelease notes`;
  const assets = ['release.json', 'i247.tgz.sha256', 'i247.tgz'].map(name => ({ name }));
  const release = { tag_name: publishedTag, draft: false, body, assets };
  const replies: Record<string, string> = {
    'releases?per_page=100&page=1': JSON.stringify(scenario === 'missing' ? [] : Array(100).fill({ ...release, tag_name: 'latest' })),
    'releases?per_page=100&page=2': JSON.stringify([
      { ...release, tag_name: 'latest' },
      { ...release, draft: true },
      { ...release, body: null, tag_name: 'v0.1.0' },
      scenario === 'missing-asset' ? { ...release, assets: assets.slice(0, 2) } : release,
      ...(scenario === 'duplicate' ? [{ ...release, tag_name: 'v0.2.1' }] : []),
    ]),
    'release.json': JSON.stringify({ version: scenario === 'version-mismatch' ? '0.1.0' : publishedVersion, sha: nextSha, sha256, artifact: 'i247.tgz' }),
    [publishedTag]: JSON.stringify({ object: { type: 'commit', sha: scenario === 'tag-mismatch' ? firstSha : nextSha } }),
    'i247.tgz.sha256': scenario === 'checksum-mismatch' ? 'invalid\n' : `${sha256}  i247.tgz\n`,
  };
  vi.mocked(spawnSync).mockImplementation((command, args, options) => {
    if (command !== 'curl') return transport(command, args, options);
    const name = args!.at(-1)!.split('/').at(-1)!;
    const target = args!.indexOf('--output');
    if (target !== -1) {
      if (scenario === 'corrupt') writeFileSync(args![target + 1], 'corrupt');
      else copyFileSync(archive, args![target + 1]);
    } else {
      expect(replies[name]).toBeDefined();
    }
    return { status: 0, stdout: replies[name] } as ReturnType<typeof spawnSync>;
  });
}

it('selects the same published archive by SemVer and full SHA with a single check each', async () => {
  mockPublishedRelease(fixturePackage(nextSha, publishedVersion));
  for (const selector of [publishedVersion, publishedTag, nextSha]) {
    vi.mocked(spawnSync).mockClear();
    await runCli(publishedArgs(selector), output);
    expect(JSON.parse(output.mock.lastCall![0])).toMatchObject({ status: 'verified', sha: nextSha, version: publishedVersion, releaseNotes });
    expect(vi.mocked(spawnSync).mock.calls.filter(([, args]) => args?.at(-1) === 'check')).toHaveLength(1);
    expect(version()).toBe(nextSha);
  }
  expect(readdirSync(root).filter(name => name.startsWith('release-'))).toHaveLength(1);
});

const refusedPackages = {
  missing: 'No published i247 package',
  'missing-asset': 'No published i247 package',
  'tag-mismatch': 'identity mismatch',
  'version-mismatch': 'identity mismatch',
  'checksum-mismatch': 'checksum does not match',
  corrupt: 'Package SHA-256 digest mismatch',
  duplicate: 'Multiple published i247 releases',
  incompatible: 'delivery.targetBranch',
};

it.each(Object.entries(refusedPackages))('refuses a published update and preserves the installed runtime: %s', async (scenario, reason) => {
  await update(fixturePackage(firstSha));
  const active = readlinkSync(join(root, 'current'));
  mockPublishedRelease(fixturePackage(nextSha, publishedVersion), scenario);
  if (scenario === 'incompatible') writeFileSync(config, stringify({ ...configuration(), delivery: { targetBranch: [] } }));
  expect(() => runCli(publishedArgs(nextSha), output)).toThrow(reason);
  expect(JSON.parse(output.mock.lastCall![0])).toMatchObject({ status: 'refused', reason: asymmetric.stringContaining(reason) });
  expect(readlinkSync(join(root, 'current'))).toBe(active);
});

it('requires a pinned release selector and disallows mixing published and local modes', () => {
  expect(() => runCli(publishedArgs('latest'), output)).toThrow('stable SemVer');
  expect(() => runCli([...publishedArgs(publishedTag), '--sha', nextSha], output)).toThrow('either --ref');
});
