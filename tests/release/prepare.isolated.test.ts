import { randomUUID, generateKeyPairSync } from 'node:crypto';
import { join } from 'node:path';
import { parse } from 'yaml';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { run } from '../../scripts/build/launcher-state.mjs';
import { api, github, pages } from '../../tools/release/github.ts';

vi.mock('../../scripts/build/launcher-state.mjs');
vi.mock('../../tools/release/github.ts');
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

function preview() {
  vi.stubEnv('I247_RELEASE_NOTES_PREVIEW', '1');
  command.mockReturnValueOnce('git@github.com:maddevsio/i247.git').mockReturnValueOnce('')
    .mockReturnValueOnce(dev);
}

function proposal(assertion: string, tags: string, version = '0.1.3', lockVersion = version, rootVersion = lockVersion) {
  vi.stubEnv('I247_RELEASE_VERSION', assertion);
  command.mockReturnValueOnce('git@github.com:maddevsio/i247.git').mockReturnValueOnce('')
    .mockReturnValueOnce(dev).mockReturnValueOnce(tags).mockReturnValueOnce(JSON.stringify({ version }))
    .mockReturnValueOnce(JSON.stringify({ version: lockVersion, packages: rootVersion === 'missing' ? undefined : { '': { version: rootVersion } } }));
}

test.each(['', '0.1.3'])('opens a release PR with VERSION assertion %o', async assertion => {
  const version = '0.1.3';
  proposal(assertion, `${dev}\trefs/tags/v0.1.2\n`);
  command.mockReturnValueOnce(dev).mockReturnValue('');
  vi.mocked(pages).mockReturnValueOnce([]).mockReturnValueOnce([pull(17, 'Advance delivery', 'Closes #23')]);
  vi.mocked(api).mockReturnValue({ number: 23, html_url: 'issue-url', user: { login: 'Alice' } });
  vi.mocked(github).mockImplementation((...args) => {
    if (args[0] === 'api') return '';
    const notes = readFileSync(args.at(-1)!, 'utf8');
    expect(notes).toContain('- Advance delivery ([PR #17](pr-url), [issue #23](issue-url),');
    expect(notes).toContain('Thanks to @Alice for contributing to this release!');
    expect(notes).not.toContain('migration');
    return 'release-pr-url';
  });
  await import('../../tools/release/prepare.ts');
  const branch = `release/${version}-${dev.slice(0, 12)}`;
  expect(command).toHaveBeenCalledWith(root, 'git', ['worktree', 'add', '--detach', expect.any(String), dev]);
  expect(command).toHaveBeenCalledWith(expect.any(String), 'git', ['add', 'RELEASE.md']);
  expect(command.mock.calls.every(([, executable]) => executable === 'git')).toBe(true);
  expect(command).toHaveBeenCalledWith(expect.any(String), 'git', ['push', 'origin', `HEAD:refs/heads/${branch}`]);
  expect(github).toHaveBeenCalledWith(
    'pr', 'create', '--repo', 'maddevsio/i247', '--base', 'main', '--head', branch,
    '--title', `Release i247 v${version}`, '--body-file', expect.stringMatching(/\/RELEASE\.md$/),
  );
  expect(command).toHaveBeenLastCalledWith(root, 'git', ['worktree', 'remove', '--force', expect.any(String)]);
  expect(console.log).toHaveBeenCalledWith('release-pr-url');
});

test.each([
  ['', '0.1.3', '0.1.3', '0.1.3', '0.1.3', 'already exists'],
  ['', '0.1.4', '0.1.3', '0.1.3', '0.1.3', 'below an existing stable tag'],
  ['0.1.4', '0.1.2', '0.1.3', '0.1.3', '0.1.3', 'does not match pinned dev version'],
  ['', '0.1.2', '0.1.03', '0.1.03', '0.1.03', 'stable SemVer'],
])('refuses invalid release inputs without remote writes (%#)', async (assertion, tag, version, lock, rootLock, error) => {
  proposal(assertion, `${dev}\trefs/tags/v${tag}`, version, lock, rootLock);
  await expect(import('../../tools/release/prepare.ts')).rejects.toThrow(error);
  expect(command.mock.calls.every(([, , [verb]]) => verb !== 'push')).toBe(true);
  expect(github).not.toHaveBeenCalled();
});

test.each([
  ['0.1.2', '0.1.3'],
  ['0.1.3', '0.1.2'],
  ['0.1.3', 'missing'],
])('refuses mismatched lockfile versions %s and %s before preparing a worktree', async (lock, rootLock) => {
  proposal('', '', '0.1.3', lock, rootLock);
  await expect(import('../../tools/release/prepare.ts')).rejects.toThrow('matching versions');
  expect(command).toHaveBeenLastCalledWith(root, 'git', ['show', `${dev}:package-lock.json`]);
  expect(github).not.toHaveBeenCalled();
});

test('refuses to prepare a release from another repository', async () => {
  command.mockReturnValueOnce('https://github.com/maddevsio/i247-fork');
  await expect(import('../../tools/release/prepare.ts')).rejects.toThrow('Origin push URL');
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
  vi.mocked(pages).mockReturnValue(releases);
  command.mockReturnValueOnce('').mockReturnValueOnce(released);
  command.mockReturnValue('');
  await import('../../tools/release/prepare.ts');
  expect(command).toHaveBeenCalledWith(root, 'git', ['fetch', '--no-tags', 'origin', 'refs/tags/v0.2.0']);
  expect(command).toHaveBeenCalledWith(root, 'git', ['rev-list', '--first-parent', `${released}..${dev}`]);
});

function pull(number: number, title: string, body: string | null, extra = {}) {
  return { number, title, body, merge_commit_sha: dev, html_url: 'pr-url',
    merged_at: '2026-12-15', base: { ref: 'dev' }, user: { login: 'alice' }, ...extra };
}

test('previews the normal release notes with optional sections and no release writes', async () => {
  preview();
  command.mockReturnValueOnce(dev);
  const migration = pull(17, 'Advance delivery', '## Migration\nMove the configuration.\nThen restart.\n## Notes\nIgnore this.');
  const plain = pull(18, 'Refresh help', null, { user: null });
  vi.mocked(pages).mockReturnValueOnce([]).mockReturnValueOnce([migration, migration, plain,
    pull(19, 'Open', null, { merged_at: null }), pull(20, 'Other revision', null, { merge_commit_sha: 'other' }),
    pull(21, 'Release', null, { base: { ref: 'main' } }),
  ]);
  vi.mocked(github).mockReturnValueOnce(JSON.stringify({
    number: 23, url: 'issue-url', author: { login: 'bob' },
  })).mockReturnValueOnce('');
  await import('../../tools/release/prepare.ts');
  expect(console.log).toHaveBeenCalledWith([
    `Source SHA: [\`aaaaaaa\`](https://github.com/maddevsio/i247/commit/${dev})`,
    `Integration SHA: [\`aaaaaaa\`](https://github.com/maddevsio/i247/commit/${dev})`,
    '', '## Changes', '',
    `- Advance delivery ([PR #17](pr-url), [issue #23](issue-url), [\`aaaaaaa\`](https://github.com/maddevsio/i247/commit/${dev}))`,
    `- Refresh help ([PR #18](pr-url), [\`aaaaaaa\`](https://github.com/maddevsio/i247/commit/${dev}))`,
    '', '## Incompatible changes and migration', '', '- Move the configuration.', '  Then restart.',
    '', 'Thanks to @alice, @bob for contributing to this release!', '',
  ].join('\n'));
  expect(command).toHaveBeenLastCalledWith(root, 'git', ['rev-list', '--first-parent', `origin/main..${dev}`]);
  expect(github).toHaveBeenCalledTimes(2);
});

test('coalesces native and closing references and ignores a closing reference to a PR', async () => {
  preview();
  command.mockReturnValueOnce(dev);
  const pr = pull(17, 'Advance delivery', [
    'Closes #23. Fixes #24. Resolves other/repo#25.', '## Migration', 'None.',
  ].join('\n'), { user: null });
  vi.mocked(pages).mockReturnValueOnce([]).mockReturnValueOnce([pr]);
  vi.mocked(github).mockReturnValueOnce(JSON.stringify({
    number: 23, url: 'https://github.com/maddevsio/i247/issues/23', author: null,
  })).mockReturnValueOnce(JSON.stringify({
    number: 25, html_url: 'https://github.com/other/repo/issues/25', user: null,
  }));
  vi.mocked(api).mockReturnValueOnce({ number: 24, html_url: 'pr-url', pull_request: {}, user: null });
  await import('../../tools/release/prepare.ts');
  const notes: unknown = vi.mocked(console.log).mock.calls[0][0];
  expect(notes).toContain('[issue #23](https://github.com/maddevsio/i247/issues/23), [issue #25](https://github.com/other/repo/issues/25)');
  expect(notes).not.toMatch(/issue #24|migration|Thanks to/u);
  expect(api).toHaveBeenCalledExactlyOnceWith('issues/24');
  expect(github).toHaveBeenLastCalledWith('api', '--hostname', 'github.com', 'repos/other/repo/issues/25');
});

test.each(['matched', 'different'])('handles a release App repository that is %s', async target => {
  const project = temporaryDirectory('release-app-');
  try {
    const { github: { readiness }, roles, ...factory } = parse(readFileSync('i247.yaml', 'utf8')) as {
      github: { readiness: { repository: string; ciSource: { repository: string } } }; roles: Record<string, { context?: unknown }>;
    };
    for (const role of Object.values(roles)) delete role.context;
    if (target === 'different') readiness.repository = readiness.ciSource.repository = 'other/project';
    const bot = { appId: 123, installationId: 456, privateKeyRef: 'env:I247_RELEASE_FIXTURE_KEY' };
    writeFileSync(join(project.path, 'i247.yaml'), JSON.stringify({
      ...factory, roles, context: {}, github: { readiness, identity: { bot } },
    }));
    mkdirSync(join(project.path, 'prompts'));
    copyFileSync('prompts/observer-tick.md', join(project.path, 'prompts/observer-tick.md'));
    vi.spyOn(process, 'cwd').mockReturnValue(project.path);
    vi.stubEnv('I247_GITHUB_IDENTITY', 'bot');
    if (target === 'different') {
      await expect(import('../../tools/release/prepare.ts')).rejects.toThrow('Release configuration must target');
      expect(command).not.toHaveBeenCalled();
      return;
    }
    const key = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' });
    vi.stubEnv('I247_RELEASE_FIXTURE_KEY', String(key));
    const installation = randomUUID();
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(Response.json({ id: 456, app_id: 123, app_slug: 'release-fixture' }))
      .mockResolvedValueOnce(Response.json({ token: installation, expires_at: '2099-01-01T01:00:00Z' }))
      .mockResolvedValueOnce(Response.json({ total_count: 1, repositories: [{ id: 789, full_name: 'maddevsio/i247' }] }));
    vi.stubGlobal('fetch', fetch);
    proposal('', '');
    command.mockReturnValueOnce(dev).mockReturnValue('');
    vi.mocked(pages).mockReturnValueOnce([]).mockReturnValueOnce([pull(17, 'App identity', '## Notes\n\nMigration: Set up the new writer.\n\n## Final acceptance\n')]);
    vi.mocked(github).mockReturnValueOnce('').mockReturnValueOnce('release-pr-url');
    await import('../../tools/release/prepare.ts');
    expect(new Headers(fetch.mock.calls[2]?.[1]?.headers).get('authorization')).toBe(`Bearer ${installation}`);
    expect(github).toHaveBeenCalledWith('api', 'repos/maddevsio/i247/pulls', '--method', 'POST',
      '-f', 'base=main', '-f', expect.stringMatching(/^head=release\//), '-f', expect.stringMatching(/^title=Release/),
      '-f', expect.stringContaining('Set up the new writer.'), '--jq', '.html_url');
  } finally {
    vi.unstubAllGlobals();
    project.remove();
  }
});
