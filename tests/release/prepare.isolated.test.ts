import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { run } from '../../scripts/build/launcher-state.mjs';

vi.mock('../../scripts/build/launcher-state.mjs');
const command = vi.mocked(run);
const dev = 'a'.repeat(40);
const root = process.cwd();

beforeEach(() => {
  vi.resetAllMocks();
  vi.resetModules();
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

function proposal(override: string, tags: string) {
  vi.stubEnv('I247_RELEASE_VERSION', override);
  command.mockReturnValueOnce('git@github.com:maddevsio/i247.git').mockReturnValueOnce('')
    .mockReturnValueOnce(dev).mockReturnValueOnce(tags).mockReturnValueOnce('{"version":"0.1.0"}');
}

test.each([['', '0.1.9'], ['0.2.0', '0.2.0']])('opens a release PR with proposal override %o', async (override, version) => {
  proposal(override, `${dev}\trefs/tags/v0.1.8\n`);
  command.mockReturnValueOnce('').mockReturnValueOnce('- Advance delivery (abc123)');
  command.mockImplementation((directory: string, executable: string) => {
    if (executable !== 'gh') return '';
    expect(readFileSync(join(directory, 'RELEASE.md'), 'utf8')).toContain('Advance delivery (abc123)');
    return 'release-pr-url';
  });
  await import('../../src/release/prepare.ts');
  const branch = `release/${version}-${dev.slice(0, 12)}`;
  expect(command).toHaveBeenCalledWith(expect.any(String), 'npm', [
    'version', version, '--no-git-tag-version', '--ignore-scripts', '--allow-same-version',
  ]);
  expect(command).toHaveBeenCalledWith(expect.any(String), 'git', ['push', 'origin', `HEAD:refs/heads/${branch}`]);
  expect(command).toHaveBeenCalledWith(expect.any(String), 'gh', [
    'pr', 'create', '--repo', 'maddevsio/i247', '--base', 'main', '--head', branch,
    '--title', `Release i247 v${version}`, '--body-file', 'RELEASE.md',
  ]);
  expect(command).toHaveBeenLastCalledWith(root, 'git', ['worktree', 'remove', '--force', expect.any(String)]);
  expect(console.log).toHaveBeenCalledWith('release-pr-url');
});

test('refuses a version already reserved by a remote tag', async () => {
  proposal('0.2.0', `${dev}\trefs/tags/v0.2.0`);
  await expect(import('../../src/release/prepare.ts')).rejects.toThrow('tag v0.2.0 already exists');
  expect(command).toHaveBeenCalledTimes(5);
});

test('refuses to prepare a release from another repository', async () => {
  command.mockReturnValueOnce('https://github.com/maddevsio/i247-fork');
  await expect(import('../../src/release/prepare.ts')).rejects.toThrow('Origin push URL');
  expect(command).toHaveBeenCalledTimes(1);
});

test('uses the most recently published stable version as the changelog base', async () => {
  proposal('', '');
  const released = 'c'.repeat(40);
  const releases = [
    { tag_name: 'v0.1.0', published_at: '2026-01-01' },
    { tag_name: 'v0.2.0', published_at: '2026-03-01' },
    { tag_name: 'v0.1.1', published_at: '2026-02-01' },
    { tag_name: 'v0.3.0', draft: true },
    { tag_name: 'v0.4.0', prerelease: true },
    { tag_name: 'unrelated', published_at: '2026-12-01' },
  ];
  command.mockReturnValueOnce(releases.map(release => JSON.stringify(release)).join('\n'))
    .mockReturnValueOnce('').mockReturnValueOnce(released);
  command.mockReturnValue('');
  await import('../../src/release/prepare.ts');
  expect(command).toHaveBeenCalledWith(root, 'git', ['fetch', '--no-tags', 'origin', 'refs/tags/v0.2.0']);
  expect(command).toHaveBeenCalledWith(root, 'git', ['log', '--format=- %s (%h)', `${released}..${dev}`]);
});
