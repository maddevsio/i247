import { expect, it, vi } from 'vitest';
import { computeCiPlan, selectedPhase } from '../../src/ci/plan.js';

const head = 'a'.repeat(40), base = 'b'.repeat(40), merge = 'c'.repeat(40);
const dispatch = { EXPECTED_SHA: head, EXPECTED_BASE: base, EXPECTED_MERGE: merge, CANDIDATE_PR: '17', GITHUB_REPOSITORY: 'owner/repo' };
const rules = { documentation: ['docs/', 'README.md'], adr: ['docs/adr/'] };
const raw = (path: string) => `:100644 100644 ${base} ${merge} M\0${path}\0`;
const green = { head_sha: base, conclusion: 'success', event: 'push', head_branch: 'main' };
const planWith = (paths: string, checkout = `${merge}\n${base} ${head}\n`, runs = [green]) => vi.fn()
  .mockReturnValueOnce({ status: 0, stdout: checkout })
  .mockReturnValueOnce({ status: 0, stdout: paths })
  .mockReturnValueOnce({ status: 0, stdout: JSON.stringify({ workflow_runs: runs }) });

it('selects exact configuration files against the verified base and retains only configuration validation', () => {
  const execute = planWith(raw('i247.yaml') + raw('i247.bootstrap.yaml'));
  const plan = computeCiPlan(dispatch, false, execute, () => rules);
  expect(plan).toMatchObject({ reason: 'configuration', selective: true, files: ['i247.yaml', 'i247.bootstrap.yaml'] });
  expect(execute.mock.calls[1][1]).toEqual(['diff', '--raw', '--no-abbrev', '--no-renames', '--no-ext-diff', '--ignore-submodules=none', '-z', base, merge]);
  const phases = ['identity', 'plan', 'install', 'configuration', 'organisation', 'adr', 'tests', 'build', 'conformance'];
  expect(phases.filter(phase => selectedPhase(plan, phase))).toEqual(['identity', 'plan', 'install', 'configuration']);
});

it.each([
  ['an ADR', raw('docs/adr/active/decision.md'), true, 'adr'],
  ['documentation', raw('README.md'), true, 'documentation'],
  ['empty diff', '', false, 'no changed paths'],
  ['missing diff path', raw('README.md').split('\0')[0] + '\0', false, 'plan unavailable'],
  ['empty diff path', raw('README.md').replace('README.md', ''), false, 'plan unavailable'],
  ['truncated diff', raw('README.md').slice(0, -1), false, 'plan unavailable'],
  ['config removed', raw('i247.yaml').replace('100644 100644', '100644 000000').replace(' M\0', ' D\0'), false, 'plan unavailable'],
  ['symlink', raw('README.md').replace('100644 100644', '100644 120000'), false, 'plan unavailable'],
])('classifies %s', (_label, paths, selective, reason) => {
  const plan = computeCiPlan(dispatch, false, planWith(paths), () => rules);
  expect(plan).toMatchObject({ selective, reason });
  expect(selectedPhase(plan, 'conformance')).toBe(!selective);
});

it.each([
  ['mixed documentation and config', raw('README.md') + raw('i247.yaml')],
  ['mixed docs and code', raw('README.md') + raw('src/ci/plan.ts')],
  ['mixed config and CI', raw('i247.yaml') + raw('.github/workflows/check.yml')],
  ['another YAML file', raw('examples/i247.yaml')],
  ['bootstrap code', raw('src/bootstrap/bootstrap.ts')],
  ['schema', raw('src/config/config.ts')],
  ['tooling', raw('scripts/install-dependencies.sh')],
  ['unknown path', raw('other.md')],
])('runs all phases for %s', (_label, paths) => {
  const plan = computeCiPlan(dispatch, false, planWith(paths), () => rules);
  expect(plan).toMatchObject({ selective: false, reason: 'code, configuration or unclassified paths' });
  expect(['configuration', 'organisation', 'tests', 'conformance'].every(phase => selectedPhase(plan, phase))).toBe(true);
});

it('runs full if the observed checkout does not match or the exact base has no green run', () => {
  const changed = raw('i247.yaml');
  expect(computeCiPlan(dispatch, false, planWith(changed, `${merge}\n${head} ${base}`), () => rules).reason).toBe('plan unavailable');
  expect(computeCiPlan(dispatch, false, planWith(changed, undefined, [{ ...green, head_sha: head }]), () => rules).reason).toBe('base main has no verified green CI');
});

it('requires complete successful observations and valid dispatch selectors', () => {
  const changed = raw('README.md');
  for (const selectors of [{ CANDIDATE_PR: '' }, { EXPECTED_SHA: 'not-a-commit' }]) {
    const execute = planWith(changed);
    expect(computeCiPlan({ ...dispatch, ...selectors }, false, execute, () => rules).reason).toBe('plan unavailable');
    expect(execute).not.toHaveBeenCalled();
  }
  const failed = vi.fn().mockReturnValue({ status: 0, stdout: '', error: new Error('truncated process output') });
  expect(computeCiPlan(dispatch, false, failed, () => rules).reason).toBe('plan unavailable');
});

it('runs full for a batch without a single exact merge tuple', () => {
  const execute = vi.fn();
  const plan = computeCiPlan({ CANDIDATE_BATCH: '#17 #43' }, false, execute);
  expect(plan).toMatchObject({ reason: 'batch candidate', selective: false });
  expect(selectedPhase(plan, 'conformance')).toBe(true);
  expect(execute).not.toHaveBeenCalled();
});

it('requires green from the exact dispatch target branch to select the short plan', () => {
  const input = { ...dispatch, GITHUB_REF_NAME: 'dev' };
  const execute = planWith(raw('i247.yaml'), undefined, [{ ...green, head_branch: 'dev' }]);
  expect(computeCiPlan(input, false, execute, () => rules).selective).toBe(true);
  expect(execute).toHaveBeenNthCalledWith(3, 'gh', ['api', `repos/owner/repo/actions/workflows/check.yml/runs?branch=dev&event=push&head_sha=${base}&status=success&per_page=100`]);
  expect(computeCiPlan(input, false, planWith(raw('i247.yaml')), () => rules).reason).toBe('base dev has no verified green CI');
});
