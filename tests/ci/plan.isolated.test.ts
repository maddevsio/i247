import { afterEach, expect, it, vi } from 'vitest';
import { spawnSync } from 'node:child_process';
import { classifyChanges, computeCiPlan, selectedPhase } from '../../src/ci/plan.js';
vi.mock('node:child_process', () => ({ spawnSync: vi.fn() }));
afterEach(() => vi.restoreAllMocks());
const rules = { documentation: ['docs/', 'README.md'], adr: ['docs/adr/'] };
const base = 'a'.repeat(40);
const green = { head_sha: base, conclusion: 'success', event: 'push', head_branch: 'main' };

it('allows only configured Markdown documentation and ADRs over a green base', () => {
  for (const files of [['README.md'], ['docs/nested/a.md'], ['docs/adr/active/example-decision.md']]) {
    const plan = classifyChanges(files, true, rules);
    expect(plan).toMatchObject({ selective: true, reason: files[0].includes('/adr/') ? 'adr' : 'documentation' });
    expect(selectedPhase(plan, 'tests')).toBe(false);
    expect(selectedPhase(plan, 'build')).toBe(false);
    expect(selectedPhase(plan, 'smoke')).toBe(false);
    expect(selectedPhase(plan, 'conformance')).toBe(false);
    expect(selectedPhase(plan, 'organisation')).toBe(true);
    expect(selectedPhase(plan, 'install')).toBe(true);
  }
  for (const path of ['src/ci/a.ts', 'tests/ci/a.test.ts', 'package.json', '.github/workflows/check.yml', 'unknown.md', 'docs/tool.ts', 'i247.yaml', 'i247.bootstrap.yaml']) {
    expect(classifyChanges([path], true, rules).selective).toBe(false);
  }
  expect(classifyChanges([], true, rules).reason).toBe('no changed paths');
  const uncertain = classifyChanges(['README.md'], false, rules);
  expect(selectedPhase(uncertain, 'tests')).toBe(true);
  expect(selectedPhase(uncertain, 'conformance')).toBe(true);
});

it('observes merge base and exact green main push; includes uncommitted and untracked local changes', () => {
  const execute = vi.fn().mockReturnValue({ status: 0, stdout: '' });
  const seed = (local: boolean, runs: unknown[]) => {
    execute.mockReturnValueOnce({ status: 0, stdout: base }).mockReturnValueOnce({ status: 0, stdout: 'README.md\0' });
    if (local) execute.mockReturnValueOnce({ status: 0, stdout: 'README.md\0docs/new.md\0' });
    execute.mockReturnValueOnce({ status: 0, stdout: JSON.stringify({ workflow_runs: runs }) });
  };
  seed(false, [green]);
  expect(computeCiPlan({ GITHUB_REPOSITORY: 'o/r' }, false, execute, () => rules).selective).toBe(true);
  expect(execute.mock.calls[1][1]).toEqual(['diff', '--name-only', '--no-renames', '-z', base, 'HEAD']);
  seed(true, [green]);
  expect(computeCiPlan({ GITHUB_REPOSITORY: 'o/r' }, true, execute).files).toEqual(['README.md', 'docs/new.md']);
  const invalid = [{ ...green, head_sha: 'b'.repeat(40) }, { ...green, conclusion: 'failure' }, { ...green, event: 'workflow_dispatch' }, { ...green, head_branch: 'feature' }];
  seed(false, invalid);
  expect(computeCiPlan({ GITHUB_REPOSITORY: 'o/r' }, false, execute, () => rules).selective).toBe(false);
});

it.each(['main', 'dev'])('selects the full plan on %s pushes before any Git, green-base or policy observation', branch => {
  const execute = vi.fn();
  const policy = vi.fn();
  const plan = computeCiPlan({ GITHUB_EVENT_NAME: 'push', GITHUB_REF_NAME: branch, GITHUB_REPOSITORY: 'o/r' }, false, execute, policy);
  expect(plan).toEqual({ reason: `push to ${branch}`, selective: false, files: [] });
  for (const phase of ['organisation', 'adr', 'typecheck', 'lint', 'duplicates', 'deadcode', 'healthgate', 'tests', 'build', 'smoke', 'conformance']) {
    expect(selectedPhase(plan, phase)).toBe(true);
  }
  expect(execute).not.toHaveBeenCalled();
  expect(policy).not.toHaveBeenCalled();
});

it('runs full on malformed config, invalid git, API failures and missing evidence', () => {
  const execute = vi.fn().mockReturnValue({ status: 1, stdout: '' });
  expect(computeCiPlan({}, true, execute).reason).toBe('plan unavailable');
  execute.mockReturnValue({ status: 0, stdout: 'bad' });
  expect(computeCiPlan({ GITHUB_EVENT_NAME: 'push' }, false, execute).selective).toBe(false);
  execute.mockReturnValueOnce({ status: 0, stdout: base }).mockReturnValueOnce({ status: 0, stdout: '' })
    .mockReturnValueOnce({ status: 0, stdout: 'o/r' }).mockReturnValueOnce({ status: 0, stdout: '{' });
  expect(computeCiPlan({}, false, execute).reason).toBe('plan unavailable');
  vi.mocked(spawnSync).mockReturnValue({ status: 1, stdout: '' } as ReturnType<typeof spawnSync>);
  expect(computeCiPlan({})).toMatchObject({ selective: false, files: [] });
});

it('falls back on malformed policy and preserves Git path bytes without trimming', () => {
  const execute = vi.fn().mockReturnValue({ status: 0, stdout: '' });
  const seed = (files: string) => execute.mockReturnValueOnce({ status: 0, stdout: `${base}\n` })
    .mockReturnValueOnce({ status: 0, stdout: files })
    .mockReturnValueOnce({ status: 0, stdout: 'o/r\n' })
    .mockReturnValueOnce({ status: 0, stdout: JSON.stringify({ workflow_runs: [green] }) });
  seed('README.md\0');
  expect(computeCiPlan({}, false, execute, () => { throw new Error('bad policy'); }).reason).toBe('plan unavailable');
  seed(' README.md\0');
  expect(computeCiPlan({}, false, execute, () => rules)).toMatchObject({ selective: false, files: [' README.md'] });
});

it.each([0, 1, 2])('checks current-main ancestry, with git exit %s', status => {
  const execute = vi.fn().mockReturnValue({ status: 0, stdout: '' });
  execute.mockReturnValueOnce({ status: 0, stdout: base }).mockReturnValueOnce({ status: 0, stdout: 'src/cli/cli.ts\0' })
    .mockReturnValueOnce({ status: 0, stdout: JSON.stringify({ workflow_runs: [green] }) })
    .mockReturnValueOnce({ status, stdout: '' });
  const plan = computeCiPlan({ GITHUB_REPOSITORY: 'o/r' }, false, execute, () => rules);
  expect(selectedPhase(plan, 'conformance')).toBe(status !== 1);
  expect(selectedPhase(plan, 'tests')).toBe(true);
  if (status === 2) expect(plan.reason).toBe('plan unavailable');
  else expect(plan.behindMain).toBe(status === 1);
});
