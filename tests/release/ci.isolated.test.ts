import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { run } from '../../scripts/build/launcher-state.mjs';
import { api, github, pages } from '../../tools/release/github.ts';
import { releaseCiWriter } from '../../tools/release/ci-writer.ts';
import { dispatchReleaseCi, releaseCiPlan } from '../../tools/release/ci.ts';

vi.mock('../../scripts/build/launcher-state.mjs');
vi.mock('../../tools/release/github.ts');
vi.mock('../../tools/release/ci-writer.ts');

const [head, base, merge] = ['a', 'b', 'c'].map(value => value.repeat(40));
const repository = 'maddevsio/i247';
const ref = 'release/0.1.0-0123456789ab';
const writer = { root: '/runtime/source', sha: base, entry: '/runtime/source/tools/release/ci-main.ts' };

function pull() {
  return { number: 123, state: 'open', mergeable: true, merge_commit_sha: merge,
    head: { ref, sha: head, repo: { full_name: repository } },
    base: { ref: 'main', sha: base, repo: { full_name: repository } } };
}

function fixture(pr: unknown = pull(), parents = [base, head], liveMerge = merge, commit = merge) {
  vi.mocked(api).mockReturnValueOnce(pr).mockReturnValueOnce({ commit: { sha: base } })
    .mockReturnValueOnce({ sha: commit, parents: parents.map(sha => ({ sha })) });
  vi.mocked(pages).mockReturnValue([{ filename: 'RELEASE.md', status: 'added' }]);
  vi.mocked(run).mockReturnValue(`${liveMerge}\trefs/pull/123/merge\n`);
}

beforeEach(() => {
  vi.resetModules();
  vi.resetAllMocks();
  vi.stubEnv('I247_RELEASE_PR', '123');
  vi.stubEnv('I247_RELEASE_DRY_RUN', '1');
  vi.stubEnv('I247_RELEASE_RUNTIME', '/runtime');
  vi.mocked(releaseCiWriter).mockReturnValue(writer);
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test('the release entrypoint preview reports the observed tuple and actual dispatch without writes', async () => {
  fixture();
  await import('../../tools/release/ci-main.ts');
  expect(console.log).toHaveBeenCalledOnce();
  expect(JSON.parse(vi.mocked(console.log).mock.calls[0][0] as string)).toMatchObject({
    repository, pr: 123, target: 'main', head, base, merge, writer,
    dispatch: ['workflow', 'run', 'check.yml', '--repo', `github.com/${repository}`, '--ref', 'main',
      '--field', `expected_sha=${head}`, '--field', 'candidate_short_sha=aaaaaaa', '--field', `candidate_ref=${ref}`,
      '--field', 'candidate_pr=123', '--field', `expected_merge=${merge}`, '--field', `expected_base=${base}`,
      '--field', 'merge_short_sha=ccccccc', '--field', 'base_short_sha=bbbbbbb'],
  });
  expect(github).not.toHaveBeenCalled();
  expect(api).toHaveBeenCalledTimes(3);
  expect(pages).toHaveBeenCalledExactlyOnceWith('pulls/123/files?per_page=100');
  expect(run).toHaveBeenCalledExactlyOnceWith(process.cwd(), 'git',
    ['ls-remote', `https://github.com/${repository}.git`, 'refs/pull/123/merge'], { timeout: 30000 });
});

test('the release entrypoint hands live dispatch to the verified writer', async () => {
  vi.stubEnv('I247_RELEASE_DRY_RUN', '0');
  vi.mocked(run).mockReturnValue('writer result');
  await import('../../tools/release/ci-main.ts');
  expect(run).toHaveBeenCalledExactlyOnceWith('/runtime/source/tools/release', process.execPath,
    ['--experimental-strip-types', writer.entry, '--writer'], expect.objectContaining({ timeout: 300000 }));
  expect(github).not.toHaveBeenCalled();
});

function writerMode() {
  vi.stubGlobal('process', Object.assign(Object.create(process) as NodeJS.Process, { argv: ['node', 'entry', '--writer'] }));
  vi.stubEnv('I247_RELEASE_DRY_RUN', '0');
}

test('the verified writer dispatches one exact request', async () => {
  writerMode();
  vi.stubEnv('I247_RELEASE_HEAD', head);
  vi.stubEnv('I247_RELEASE_BASE', base);
  vi.stubEnv('I247_RELEASE_MERGE', merge);
  vi.mocked(releaseCiWriter).mockReturnValue({ ...writer, entry: new URL('../../tools/release/ci-main.ts', import.meta.url).pathname });
  fixture();
  await import('../../tools/release/ci-main.ts');
  expect(github).toHaveBeenCalledExactlyOnceWith('workflow', 'run', 'check.yml', '--repo', `github.com/${repository}`, '--ref', 'main',
    '--field', `expected_sha=${head}`, '--field', 'candidate_short_sha=aaaaaaa', '--field', `candidate_ref=${ref}`,
    '--field', 'candidate_pr=123', '--field', `expected_merge=${merge}`, '--field', `expected_base=${base}`,
    '--field', 'merge_short_sha=ccccccc', '--field', 'base_short_sha=bbbbbbb');
});

test('refuses when the writer changed before execution', async () => {
  writerMode();
  await expect(import('../../tools/release/ci-main.ts')).rejects.toThrow('writer changed');
  expect(github).not.toHaveBeenCalled();
});

test.each(['I247_RELEASE_RUNTIME', 'I247_RELEASE_PR', 'I247_RELEASE_DRY_RUN'])('refuses incomplete entrypoint settings (%s)', async key => {
  vi.stubEnv(key, undefined);
  await expect(import('../../tools/release/ci-main.ts')).rejects.toThrow('Set RELEASE_PR, RUNTIME and DRY_RUN');
});

test('fails closed without a verified writer', async () => {
  vi.mocked(releaseCiWriter).mockImplementation(() => { throw new Error('No verified source writer'); });
  await expect(import('../../tools/release/ci-main.ts')).rejects.toThrow('No verified source writer');
  expect(api).not.toHaveBeenCalled();
  expect(github).not.toHaveBeenCalled();
});

test.each([
  { number: 124 }, { state: 'closed' }, { base: { ...pull().base, ref: 'dev' } },
  { base: { ...pull().base, repo: null } }, { head: { ...pull().head, repo: null } },
  { head: { ...pull().head, ref: 'feature/change' } },
])('rejects another PR identity or an ordinary dev PR (%j)', changes => {
  fixture({ ...pull(), ...changes });
  expect(() => releaseCiPlan('123')).toThrow('not an open internal i247 release');
  expect(github).not.toHaveBeenCalled();
});

test('requires a valid PR number and changed release notes', () => {
  fixture();
  vi.mocked(pages).mockReturnValue([{ filename: 'RELEASE.md', status: 'removed' }, { filename: 'package.json', status: 'modified' }]);
  expect(() => releaseCiPlan('bad')).toThrow('positive PR number');
  expect(() => releaseCiPlan('123')).toThrow('not an open internal i247 release');
});

test.each([
  { mergeable: null }, { merge_commit_sha: null }, { merge_commit_sha: 'bad' }, { base: { ...pull().base, sha: head } },
])('refuses an unavailable or stale merge observation (%j)', changes => {
  fixture({ ...pull(), ...changes });
  expect(() => releaseCiPlan('123')).toThrow('no current exact merge result');
});

test.each([
  [[base, head], head, merge], [[base], merge, merge], [[head, head], merge, merge],
  [[base, base], merge, merge], [[base, head], merge, head],
])('refuses a stale merge ref, commit or ordered parents', (parents, liveMerge, commit) => {
  fixture(pull(), parents, liveMerge, commit);
  expect(() => releaseCiPlan('123')).toThrow('does not match the live head and base');
});

test.each([[base, base, merge], [head, head, merge], [head, base, head], [head, base]])('refuses stale or missing pinned values', (...expected) => {
  fixture();
  expect(() => dispatchReleaseCi(releaseCiPlan('123'), expected)).toThrow('changed or was omitted');
  expect(github).not.toHaveBeenCalled();
});

test('reports an uncertain request without retrying', () => {
  fixture();
  vi.mocked(github).mockImplementation(() => { throw new Error('transport failed'); });
  expect(() => dispatchReleaseCi(releaseCiPlan('123'), [head, base, merge])).toThrow('outcome uncertain');
  expect(github).toHaveBeenCalledOnce();
});
