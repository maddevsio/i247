import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readlinkSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { runCli } from '../../src/cli/cli.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';

vi.mock('node:child_process', async load => ({ ...await load<typeof import('node:child_process')>(), spawnSync: vi.fn() }));
let temp: ReturnType<typeof temporaryDirectory>;
let root: string;
let config: string;
const firstSha = 'a'.repeat(40);
const nextSha = 'b'.repeat(40);
const publishedVersion = '0.2.0';
const publishedTag = 'v0.2.0';
const output = vi.fn<(text: string) => void>();

beforeEach(() => {
  temp = temporaryDirectory('release-check-');
  root = join(temp.path, 'runtime');
  config = join(temp.path, 'factory.yaml');
  output.mockClear();
});

afterEach(() => { vi.clearAllMocks(); temp.remove(); });

function stagePackage() {
  const release = join(root, 'release');
  mkdirSync(join(release, 'dist'), { recursive: true });
  writeFileSync(join(release, 'package.json'), JSON.stringify({ name: 'i247', version: '0.1.0' }));
  writeFileSync(join(release, 'dist/release.json'), JSON.stringify({ sha: firstSha }));
  symlinkSync(release, join(root, 'current'));
}

function mockReleaseCheck(version: string, sha: string, activeTagSha = firstSha) {
  const tag = `v${version}`;
  const assets = ['i247.tgz', 'i247.tgz.sha256', 'release.json'].map(name => ({ name }));
  const replies = new Map([
    ['latest', { tag_name: tag, draft: false, body: `Source SHA: ${sha}`, assets }],
    ['release.json', { version, sha, sha256: 'e'.repeat(64), artifact: 'i247.tgz' }],
    [tag, { object: { type: 'commit', sha } }],
    ['v0.1.0', { object: { type: 'commit', sha: tag === 'v0.1.0' ? sha : activeTagSha } }],
  ]);
  vi.mocked(spawnSync).mockImplementation((command, args) => {
    expect(command).toBe('curl');
    expect(args).not.toContain('--output');
    const data = replies.get(args!.at(-1)!.split('/').at(-1)!);
    expect(data).toBeDefined();
    return { status: 0, stdout: JSON.stringify(data) } as ReturnType<typeof spawnSync>;
  });
}

it.each([
  { version: '0.1.0', sha: firstSha, status: 'up-to-date' },
  { version: publishedVersion, sha: nextSha, status: 'update-available' },
  { version: '0.1.0', sha: nextSha, status: 'unknown' },
])('reports $status without downloading an archive or changing pointers', async ({ version, sha, status }) => {
  stagePackage();
  const active = readlinkSync(join(root, 'current'));
  const paths = readdirSync(root);
  mockReleaseCheck(version, sha);
  vi.stubEnv('HARNESS_RUNTIME', root);
  try {
    await runCli(['update', '--check', '--format', 'json'], output);
    expect(JSON.parse(output.mock.lastCall![0])).toMatchObject({
      status, runtime: root, active: { version: '0.1.0', sha: firstSha },
      latest: { version, sha, releaseNotes: `https://github.com/maddevsio/i247/releases/tag/v${version}` },
    });
    await runCli(['update', '--check', '--runtime', root], output);
    expect(output.mock.lastCall![0]).toContain(`${status}\nActive: i247 0.1.0 (${firstSha})`);
    expect(readlinkSync(join(root, 'current'))).toBe(active);
    expect(readdirSync(root)).toEqual(paths);
  } finally { vi.unstubAllEnvs(); }
});

it('reports unavailable release metadata and rejects mixed update modes', async () => {
  mkdirSync(root);
  vi.mocked(spawnSync).mockReturnValue({ status: 22, stdout: '' } as ReturnType<typeof spawnSync>);
  const args = ['update', '--runtime', root, '--check', '--format', 'json'];
  await runCli(args, output);
  expect(JSON.parse(output.mock.lastCall![0])).toMatchObject({
    active: null, latest: null, status: 'unknown', reason: asymmetric.stringContaining('Runtime command failed: curl'),
  });
  await runCli(args.slice(0, -2), output);
  expect(output.mock.lastCall![0]).toBe('unknown\nActive: unknown\nRuntime command failed: curl --disable\n');
  const calls = vi.mocked(spawnSync).mock.calls.length;
  for (const extra of [['--release', publishedTag], ['--config', config]]) {
    expect(() => runCli([...args, ...extra], output)).toThrow('--check accepts only');
  }
  expect(vi.mocked(spawnSync)).toHaveBeenCalledTimes(calls);
  expect(readdirSync(root)).toEqual([]);
});

it('reports an incomparable source runtime and retains its locally pinned SHA', async () => {
  const source = join(root, 'source');
  mkdirSync(source, { recursive: true });
  writeFileSync(join(source, 'package.json'), JSON.stringify({ version: 'development' }));
  writeFileSync(join(source, '.verified-runtime.json'), JSON.stringify({ sha: firstSha }));
  symlinkSync(source, join(root, 'current'));
  mockReleaseCheck(publishedVersion, nextSha);
  await runCli(['update', '--check', '--runtime', root, '--format', 'json'], output);
  expect(JSON.parse(output.mock.lastCall![0])).toMatchObject({
    active: { sha: firstSha, version: 'development' }, status: 'unknown', reason: 'Active installation has no comparable release identity',
  });
});

it('keeps reporting latest metadata when the active pointer leads to an unrecognized runtime', async () => {
  mkdirSync(root);
  symlinkSync(temp.path, join(root, 'current'));
  mockReleaseCheck(publishedVersion, nextSha);
  await runCli(['update', '--check', '--runtime', root, '--format', 'json'], output);
  expect(JSON.parse(output.mock.lastCall![0])).toMatchObject({
    active: null, latest: { sha: nextSha }, status: 'unknown', reason: 'Active installation has no comparable release identity',
  });
});
