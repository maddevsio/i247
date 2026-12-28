import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { run } from '../../scripts/build/launcher-state.mjs';
import { api, github, pages } from '../../tools/release/github.ts';
import { repository } from '../../src/release/version.ts';
import { releaseVersion } from '../../tools/release/version.ts';

vi.mock('../../scripts/build/launcher-state.mjs');
vi.mock('../../tools/release/github.ts');
const git = vi.mocked(run);
const rest = vi.mocked(api);
const pagesMock = vi.mocked(pages);
const gh = vi.mocked(github);
const sha = 'a'.repeat(40);
const previous = 'b'.repeat(40);
const notes = '## Changes\n\n- Refresh help';
const artifact = 'i247.tgz';
const version = '0.1.4';
const tag = `v${version}`;
let directory: string;

beforeEach(() => {
  vi.resetAllMocks();
  vi.resetModules();
  directory = mkdtempSync(join(tmpdir(), 'i247-release-test-'));
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  rmSync(directory, { recursive: true, force: true });
});

test('validates pinned stable versions against numeric tags and an optional assertion', () => {
  expect(releaseVersion('0.2.11', ['other', 'v0.2.9', 'v0.2.10'])).toBe('0.2.11');
  expect(releaseVersion('1.2.8', ['v1.2.7'], '1.2.8')).toBe('1.2.8');
  expect(() => releaseVersion('0.02.0', [])).toThrow('stable SemVer');
  expect(() => releaseVersion(undefined, [])).toThrow('stable SemVer');
});

function trigger(overrides = {}) {
  const event = join(directory, 'event');
  const output = join(directory, 'output');
  vi.stubEnv('GITHUB_EVENT_PATH', event);
  vi.stubEnv('GITHUB_OUTPUT', output);
  writeFileSync(output, '');
  writeFileSync(event, JSON.stringify({ workflow_run: {
    path: '.github/workflows/check.yml@main', event: 'push', conclusion: 'success',
    head_branch: 'main', head_repository: { full_name: repository }, head_sha: sha, ...overrides,
  } }));
  return output;
}

function releasePr(overrides = {}) {
  return { number: 17, merged_at: '2026-12-14', merge_commit_sha: sha, base: { ref: 'main' },
    head: { repo: { full_name: repository }, ref: 'release/0.2.0-abcdef012345' }, ...overrides };
}

test.each(['GITHUB_EVENT_PATH', 'GITHUB_OUTPUT'])('requires %s from Actions', async path => {
  trigger();
  vi.stubEnv(path, undefined);
  await expect(import('../../tools/release/resolve.ts')).rejects.toThrow('event and output paths are required');
});

test.each([
  { path: '.github/workflows/unrelated.yml' }, { event: 'workflow_dispatch' },
  { conclusion: 'failure' }, { head_branch: 'dev' }, { head_repository: null },
])('ignores an ineligible check run %o', async override => {
  const output = trigger(override);
  await import('../../tools/release/resolve.ts');
  expect(pagesMock).not.toHaveBeenCalled();
  expect(readFileSync(output, 'utf8')).toBe('');
});

test('ignores ordinary merges and other PR associations', async () => {
  trigger();
  pagesMock.mockReturnValue([
    releasePr({ merged_at: null }), releasePr({ merge_commit_sha: previous }),
    releasePr({ base: { ref: 'dev' } }), releasePr({ head: { repo: null } }),
    releasePr({ head: { repo: { full_name: repository }, ref: 'feature' } }),
  ]);
  await import('../../tools/release/resolve.ts');
  expect(git).not.toHaveBeenCalled();
});

test('uses the recorded checked commit and the edited version after main advances', async () => {
  const output = trigger();
  pagesMock.mockReturnValue([releasePr()]);
  git.mockReturnValueOnce('RELEASE.md').mockReturnValueOnce(JSON.stringify({ version })).mockReturnValueOnce(notes);
  await import('../../tools/release/resolve.ts');
  expect(pagesMock).toHaveBeenCalledWith(`commits/${sha}/pulls?per_page=100`);
  expect(git.mock.calls.map(([, , args]) => args as unknown)).toEqual([
    ['diff', '--name-only', `${sha}^1`, sha, '--', 'RELEASE.md'],
    ['show', `${sha}:package.json`], ['show', `${sha}:RELEASE.md`],
  ]);
  expect(readFileSync(output, 'utf8')).toBe(`sha=${sha}\nversion=${version}\n`);
});

test.each([
  ['', 'Missing approved package version', 'RELEASE.md'],
  [null, 'Missing approved package version', 'RELEASE.md'],
  ['01.2.3', 'stable SemVer', 'RELEASE.md'],
  [version, 'must change RELEASE.md', ''],
  [version, 'must be present and free of the migration placeholder', 'RELEASE.md'],
])('rejects incomplete release inputs %o %s', async (selected, message, changed) => {
  trigger();
  pagesMock.mockReturnValue([releasePr()]);
  git.mockReturnValueOnce(changed).mockReturnValueOnce(JSON.stringify({ version: selected })).mockReturnValueOnce('');
  await expect(import('../../tools/release/resolve.ts')).rejects.toThrow(message);
});

test('rejects unreviewed migration notes', async () => {
  trigger();
  pagesMock.mockReturnValue([releasePr()]);
  git.mockReturnValueOnce('RELEASE.md').mockReturnValueOnce(JSON.stringify({ version }))
    .mockReturnValueOnce(`${notes}\nreplace this placeholder`);
  await expect(import('../../tools/release/resolve.ts')).rejects.toThrow('must be present and free of the migration placeholder');
});

test('rejects malformed or ambiguous event identity', async () => {
  trigger({ head_sha: 'main' });
  await expect(import('../../tools/release/resolve.ts')).rejects.toThrow('checked main commit SHA');
  vi.resetModules();
  trigger();
  pagesMock.mockReturnValue([releasePr(), releasePr({ number: 18 })]);
  await expect(import('../../tools/release/resolve.ts')).rejects.toThrow('Ambiguous release PR');
});

function releaseAssets() {
  const archive = 'checked archive';
  const sha256 = createHash('sha256').update(archive).digest('hex');
  writeFileSync(join(directory, artifact), archive);
  const installer = 'pinned installer';
  writeFileSync(join(directory, 'install-i247.sh'), installer);
  writeFileSync(join(directory, `${artifact}.sha256`), `${sha256}  ${artifact}\n`);
  writeFileSync(join(directory, 'release.json'), JSON.stringify({ artifact, sha256, sha, version, installer: { protocol: 1, sha256: createHash('sha256').update(installer).digest('hex') } }));
  vi.spyOn(process, 'argv', 'get').mockReturnValue(['node', 'publish.mjs', directory, sha, version]);
}

function existingRelease(extra = {}) {
  return { id: 1, body: `Source SHA: ${sha}\n\n${notes}`, tag_name: tag, draft: false, target_commitish: sha,
    assets: [artifact, `${artifact}.sha256`, 'release.json', 'install-i247.sh'].map(name => ({ name })), html_url: 'release-url', ...extra };
}

function ref(commit = sha) {
  return { ref: `refs/tags/${tag}`, object: { sha: commit } };
}

function setupPublication() {
  releaseAssets();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.stubEnv('GITHUB_OUTPUT', join(directory, 'out'));
  git.mockReturnValue(notes);
  pagesMock.mockReturnValue([]);
}

const starter = { id: 42, name: artifact, state: 'starter', size: 0, digest: null };

describe('publication', () => {
  beforeEach(setupPublication);

  test('creates an exact tag, drafts the release and uploads every asset before publication', async () => {
    rest.mockReturnValueOnce([{ ...ref(), ref: `refs/tags/${tag}0` }]).mockReturnValueOnce(ref())
      .mockReturnValueOnce(existingRelease({ draft: true, assets: [] })).mockReturnValueOnce(existingRelease());
    await import('../../tools/release/publish.ts');
    expect(rest).toHaveBeenCalledWith('git/refs', '-f', `ref=refs/tags/${tag}`, '-f', `sha=${sha}`);
    expect(rest).toHaveBeenCalledWith('releases', '-f', `tag_name=${tag}`, '-f', `target_commitish=${sha}`,
      '-f', `name=i247 ${tag}`, '-F', 'draft=true', '-f', `body=Source SHA: ${sha}\n\n${notes}`);
    expect(gh.mock.calls.map(call => call[3])).toEqual([artifact, `${artifact}.sha256`, 'release.json', 'install-i247.sh'].map(name => join(directory, name)));
    expect(rest).toHaveBeenLastCalledWith('releases/1', '-X', 'PATCH', '-F', 'draft=false');
    expect(readFileSync(join(directory, 'out'), 'utf8')).toMatch(/^release-id=1\ndigests=\[/u);
  });

  test('publishes one source identity and retains the prepared integration link', async () => {
    vi.stubEnv('GITHUB_OUTPUT', undefined);
    const integration = `[\`bbbbbbb\`](https://github.com/maddevsio/i247/commit/${previous})`;
    git.mockReturnValueOnce(`Source SHA: ${integration}\nIntegration SHA: ${integration}\n\n${notes}`);
    rest.mockReturnValueOnce([ref()]).mockReturnValueOnce(existingRelease({ draft: true, assets: [] }))
      .mockReturnValueOnce(existingRelease());
    await import('../../tools/release/publish.ts');
    expect(rest.mock.calls[1].at(-1)).toBe(
      `body=Source SHA: ${sha}\n\nIntegration SHA: ${integration}\n\n${notes}`,
    );
  });

  test('returns the existing release on an identical retry without changing assets', async () => {
    rest.mockReturnValue([ref()]);
    pagesMock.mockReturnValue([existingRelease()]);
    await import('../../tools/release/publish.ts');
    expect(() => readFileSync(join(directory, 'out'))).toThrow('ENOENT');
    expect(rest).toHaveBeenCalledTimes(1);
    expect(gh).not.toHaveBeenCalled();
  });

  test('recovers an interrupted draft by uploading only missing assets', async () => {
    const hash = createHash('sha256').update(readFileSync(join(directory, artifact))).digest('hex');
    rest.mockReturnValueOnce([ref()]).mockReturnValueOnce(existingRelease());
    pagesMock.mockReturnValue([existingRelease({ draft: true, assets: [{ name: artifact, digest: `sha256:${hash}` }] })]);
    await import('../../tools/release/publish.ts');
    expect(gh).toHaveBeenCalledTimes(3);
    expect(readFileSync(join(directory, 'out'), 'utf8')).toContain('release-id=1\n');
    expect(rest).toHaveBeenLastCalledWith('releases/1', '-X', 'PATCH', '-F', 'draft=false');
  });

  test('retries the upload after a failed attempt leaves an empty starter on the same draft', async () => {
    const draft = existingRelease({ draft: true, assets: [] });
    rest.mockReturnValue([ref()]);
    pagesMock.mockReturnValue([draft]);
    gh.mockImplementationOnce(() => { throw new Error('502 Bad Gateway'); });
    await expect(import('../../tools/release/publish.ts')).rejects.toThrow('502 Bad Gateway');
    expect(rest).not.toHaveBeenCalledWith('releases/1', '-X', 'PATCH', '-F', 'draft=false');

    vi.resetModules();
    gh.mockClear();
    const failedDraft = { ...draft, assets: [starter] };
    pagesMock.mockReturnValue([failedDraft]);
    rest.mockReturnValueOnce([ref()]).mockReturnValueOnce(failedDraft).mockReturnValueOnce(existingRelease());
    await import('../../tools/release/publish.ts');
    expect(rest).toHaveBeenCalledWith('releases/1');
    expect(gh).toHaveBeenNthCalledWith(1, 'api', `repos/${repository}/releases/assets/42`, '-X', 'DELETE');
    expect(gh).toHaveBeenNthCalledWith(2, 'release', 'upload', tag, join(directory, artifact), '--repo', repository);
    expect(rest).toHaveBeenLastCalledWith('releases/1', '-X', 'PATCH', '-F', 'draft=false');
  });

});

describe('publication conflicts', () => {
  beforeEach(setupPublication);

  test.each([
    ['sha', previous], ['version', '0.2.0'], ['artifact', 'other.tgz'], ['sha256', 'incorrect'],
    ['installer', undefined], ['installer', { protocol: 2 }], ['installer', { protocol: 1, sha256: 'incorrect' }],
  ])('rejects a mismatched packaged %s before making GitHub calls', async (field, value) => {
    const metadataPath = join(directory, 'release.json');
    const clean: unknown = JSON.parse(readFileSync(metadataPath, 'utf8'));
    writeFileSync(metadataPath, JSON.stringify({ ...clean as object, [field]: value }));
    await expect(import('../../tools/release/publish.ts')).rejects.toThrow('Release assets do not match');
    expect(rest).not.toHaveBeenCalled();
  });

  test('rejects a mismatched checksum file', async () => {
    writeFileSync(join(directory, `${artifact}.sha256`), 'incorrect');
    await expect(import('../../tools/release/publish.ts')).rejects.toThrow('Release assets do not match');
    expect(rest).not.toHaveBeenCalled();
  });

  test('refuses a published release whose source tag was removed', async () => {
    rest.mockReturnValue([]);
    pagesMock.mockReturnValue([existingRelease()]);
    await expect(import('../../tools/release/publish.ts')).rejects.toThrow('missing its tag or required assets');
    expect(rest).toHaveBeenCalledTimes(1);
  });

  test('refuses to replace an existing tag at a different commit', async () => {
    rest.mockReturnValue([ref(previous)]);
    await expect(import('../../tools/release/publish.ts')).rejects.toThrow(previous);
    expect(rest).toHaveBeenCalledTimes(1);
    expect(gh).not.toHaveBeenCalled();
  });

  test.each([
    [existingRelease({ tag_name: 'v9.0.0' }), 'already belongs to v9.0.0'],
    [existingRelease({ body: `Source SHA: ${previous}` }), 'belongs to another release'],
    [existingRelease({ assets: [] }), 'missing its tag or required assets'],
    [existingRelease({ draft: true, assets: [{ name: artifact, digest: 'sha256:other' }] }), 'Conflicting draft asset'],
  ])('refuses conflicting existing release or asset %#', async (existing, message) => {
    rest.mockReturnValue([ref()]);
    pagesMock.mockReturnValue([existing]);
    await expect(import('../../tools/release/publish.ts')).rejects.toThrow(message);
    expect(rest).toHaveBeenCalledTimes(1);
    expect(gh).not.toHaveBeenCalled();
  });
});

describe('starter recovery conflicts', () => {
  beforeEach(setupPublication);

  test.each([
    { state: 'uploaded' }, { size: 1 }, { digest: 'sha256:other' }, { id: 0 }, { id: 1.5 },
  ])('refuses to delete an unverified starter %#', async changes => {
    rest.mockReturnValue([ref()]);
    pagesMock.mockReturnValue([existingRelease({ draft: true, assets: [{ ...starter, ...changes }] })]);
    await expect(import('../../tools/release/publish.ts')).rejects.toThrow('Conflicting draft asset');
    expect(rest).toHaveBeenCalledTimes(1);
    expect(gh).not.toHaveBeenCalled();
  });

  test.each([
    { id: 2 }, { draft: false }, { tag_name: 'v2.0.0' }, { target_commitish: previous },
    { assets: [{ ...starter, id: 43 }, { ...starter, name: 'other.tgz' }] },
    { assets: [{ ...starter, state: 'uploaded' }] },
  ])('refuses deletion when the fresh release or asset has changed %#', async changes => {
    const draft = existingRelease({ draft: true, assets: [starter] });
    pagesMock.mockReturnValue([draft]);
    rest.mockReturnValueOnce([ref()]).mockReturnValueOnce({ ...draft, ...changes });
    await expect(import('../../tools/release/publish.ts')).rejects.toThrow('Conflicting draft asset');
    expect(rest).toHaveBeenLastCalledWith('releases/1');
    expect(gh).not.toHaveBeenCalled();
  });
});
