import * as budgetFixtures from '../fixtures/github-budget.js';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import * as checkResults from '../../src/quality/check-result.js';
import { runCiPlan } from '../../src/ci/ci-plan-runner.js';
import { runCiPhase } from '../../src/ci/ci-runner.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { candidateSha } from '../fixtures/fixture.js';

vi.mock('node:child_process', () => ({ spawnSync: vi.fn() }));
const temporary = temporaryDirectory('ci-runner-');
const env = { RUNNER_TEMP: temporary.path, GITHUB_SHA: candidateSha, GITHUB_RUN_ID: '42', GITHUB_RUN_ATTEMPT: '1',
  GITHUB_REF_NAME: 'main', GITHUB_REPOSITORY: 'owner/repo', GITHUB_EVENT_NAME: 'push', GITHUB_STEP_SUMMARY: join(temporary.path, 'summary.md') };
const report = () => JSON.parse(readFileSync(join(temporary.path, 'ci-result.json'), 'utf8'));
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.mocked(spawnSync).mockReset(); });

it('runs and persists phases, skips after failure, and always summarizes early or partial execution', () => {
  passingCommand();
  expect(runCiPhase('identity', env)).toBe(true);
  const dispatch = { ...env, GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REF_NAME: 'feature', EXPECTED_SHA: candidateSha,
    CANDIDATE_PR: '39', CANDIDATE_SHORT_SHA: candidateSha.slice(0, 7), CANDIDATE_REF: 'feature' };
  vi.mocked(spawnSync).mockReturnValueOnce({ status: 0, stdout: candidateSha } as ReturnType<typeof spawnSync>)
    .mockReturnValueOnce({ status: 0, stdout: JSON.stringify({ number: 39, state: 'open', head: { sha: candidateSha, ref: 'feature', repo: { full_name: 'owner/repo' } } }) } as ReturnType<typeof spawnSync>);
  expect(budgetFixtures.assertBudget('preinstall dispatch identity', () => runCiPhase('identity', dispatch))).toBe(true);
  expect(report().pr).toBe('39');
  runCiPhase('identity', env);
  runCiPlan(env);
  expect(runCiPhase('install', env)).toBe(true);
  vi.mocked(spawnSync).mockReturnValue({ status: 0, stdout: 'real command output', stderr: 'notes' } as ReturnType<typeof spawnSync>);
  expect(runCiPhase('gates', env)).toBe(true);
  writeSmokeReport('passed');
  expect(runCiPhase('conformance', env)).toBe(true);
  runCiPhase('smoke', env);
  runCiPhase('launcher', env);
  expect(runCiPhase('summary', env)).toBe(true);
  expect(report().stages.filter((stage: { status: string }) => stage.status !== 'passed')).toEqual([]);
  expect(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8')).toContain('✅ success');
  const calls = vi.mocked(spawnSync).mock.calls;
  expect(calls.find(call => call[1]?.[0] === 'test')![2]).toMatchObject({ env: { TEST_PROGRESS_SUMMARY: env.GITHUB_STEP_SUMMARY } });
  expect(calls.at(-1)![2]).toMatchObject({ env: { GITHUB_STEP_SUMMARY: '' } });
  vi.mocked(spawnSync).mockReturnValue({ status: 0, stdout: candidateSha } as ReturnType<typeof spawnSync>);
  runCiPhase('identity', env);
  vi.mocked(spawnSync).mockReturnValue({ status: 1 } as ReturnType<typeof spawnSync>);
  expect(runCiPhase('install', env)).toBe(false);
  runCiPhase('summary', env);
  expect(report().stages.slice(0, 3)).toMatchObject([{ status: 'passed' }, { name: 'plan', status: 'unknown' }, { name: 'install', status: 'failed', diagnostic: 'Diagnostic unavailable' }]);
  vi.mocked(spawnSync).mockReturnValue({ status: 0, stdout: 'wrong-sha' } as ReturnType<typeof spawnSync>);
  const diagnostic = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  expect(runCiPhase('identity', env)).toBe(false);
  expect(diagnostic).toHaveBeenCalledWith(expect.stringContaining('CI identity failed: Error: Checkout and run SHA mismatch'));
  runCiPhase('summary', env);
  expect(report().stages[0]).toMatchObject({ name: 'identity', status: 'failed', diagnostic: expect.stringContaining('SHA mismatch') });
  writeFileSync(join(temporary.path, 'ci-result.json'), JSON.stringify({ version: 0 }));
  runCiPhase('summary', env);
  expect(report().stages.every((stage: { status: string }) => stage.status === 'unknown')).toBe(true);
  writeFileSync(join(temporary.path, 'ci-result.json'), 'invalid');
  runCiPhase('summary', env);
  expect(() => runCiPhase('unsupported', env)).toThrow('Unknown CI phase');
});

it('rejects unsupported gate scripts without executing arbitrary commands', () => {
  expect(() => runCiPhase('gates', env, () => 'echo arbitrary-command')).toThrow('Unsupported check command');
  expect(() => runCiPhase('conformance', { ...env, GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_RUN_ID: 'dispatch-run' })).toThrow('Unknown CI phase');
  expect(() => runCiPhase('conformance', { ...env, GITHUB_REF_NAME: 'feature', GITHUB_RUN_ID: 'feature-run' })).toThrow('Unknown CI phase');
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  for (const name of ['CANDIDATE_PR', 'EXPECTED_MERGE', 'EXPECTED_BASE']) vi.stubEnv(name, undefined);
  vi.mocked(spawnSync).mockReturnValueOnce({ status: 0, stdout: 'wrong-sha' } as ReturnType<typeof spawnSync>);
  expect(runCiPhase('identity')).toBe(false);
});

it('requires and records the full matrix on main pushes, including failure', () => {
  passingCommand();
  runCiPhase('identity', env);
  expect(report().expected_stages).toContain('conformance');
  vi.mocked(spawnSync).mockReturnValue({ status: 1, stderr: 'recorded matrix failed' } as ReturnType<typeof spawnSync>);
  expect(runCiPhase('conformance', env)).toBe(false);
  expect(spawnSync).toHaveBeenLastCalledWith('npm', ['run', 'conformance'], expect.anything());
  expect(report().stages.at(-1)).toMatchObject({ name: 'conformance', status: 'failed', diagnostic: 'recorded matrix failed' });
});

it('fails static gates before tests and supports individually named workflow steps', () => {
  passingCommand();
  runCiPhase('identity', env);
  vi.mocked(spawnSync).mockClear();
  vi.mocked(spawnSync).mockReturnValue({ status: 1, stdout: 'static error' } as ReturnType<typeof spawnSync>);
  expect(runCiPhase('gates', env)).toBe(false);
  expect(spawnSync).toHaveBeenCalledTimes(1);
  expect(report().stages.find((stage: { name: string }) => stage.name === 'tests').status).toBe('skipped');
  expect(runCiPhase('adr', env)).toBe(false);
  vi.mocked(spawnSync).mockReturnValue({ status: 0, stdout: '' } as ReturnType<typeof spawnSync>);
  expect(runCiPhase('lint', env)).toBe(true);
});

function passingCommand() {
  vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  vi.mocked(spawnSync).mockReturnValue({ status: 0, stdout: candidateSha } as ReturnType<typeof spawnSync>);
}

function writeSmokeReport(status: string) {
  writeFileSync(join(temporary.path, 'tests.json'), JSON.stringify({ testResults: [
    { name: resolve('tests/main.black-box-smoke.test.ts'), assertionResults: [{ status }] },
  ] }));
}

it('appends current healthgate output without rerunning it or interpreting tool text', () => {
  passingCommand();
  const current = { ...env, GITHUB_RUN_ID: 'health-report' };
  runCiPhase('identity', current);
  const output = '- Expected\n+ Received\n  <source> | & `name`\n```\n`````\n  aligned ^\n';
  vi.mocked(spawnSync).mockReturnValue({ status: 0, stdout: output } as ReturnType<typeof spawnSync>);
  expect(runCiPhase('healthgate', current)).toBe(true);
  expect(vi.mocked(spawnSync).mock.lastCall?.[2]).toMatchObject({ env: { I247_HEALTH_DIRECTORY: join(temporary.path, 'i247-health-health-report-1') } });
  writeFileSync(env.GITHUB_STEP_SUMMARY, 'Existing summary\n');
  vi.mocked(spawnSync).mockClear();
  expect(runCiPhase('health-summary', current)).toBe(true);
  const summary = readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8');
  expect(summary).toBe(['Existing summary\n', '## Source health and complexity (report only)', '',
    'Health and the dead-code gate share the repository scope and .jscpd.json; the detailed complexity ranking scans src. See docs/code-quality.md.', '',
    '<details><summary>jscpd report</summary>', '', '``````', output, '``````', '</details>', ''].join('\n'));
  expect(spawnSync).not.toHaveBeenCalled();
});

it('uses a report-only fallback after early failure with a current successful install', () => {
  passingCommand();
  const current = { ...env, GITHUB_RUN_ID: 'health-report', GITHUB_RUN_ATTEMPT: '2' };
  writeFileSync(env.GITHUB_STEP_SUMMARY, '');
  expect(runCiPhase('health-summary', current)).toBe(true);
  expect(spawnSync).not.toHaveBeenCalled();
  expect(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8')).toBe('');
  runCiPhase('identity', current);
  runCiPhase('install', current);
  vi.mocked(spawnSync).mockReturnValue({ status: 1, stderr: 'Early failure' } as ReturnType<typeof spawnSync>);
  expect(runCiPhase('lint', current)).toBe(false);
  vi.mocked(spawnSync).mockReturnValue({ status: 0, stdout: 'Attempt 2 health report' } as ReturnType<typeof spawnSync>);
  expect(runCiPhase('health-summary', current)).toBe(true);
  expect(spawnSync).toHaveBeenLastCalledWith('npm', ['run', 'health'], expect.anything());
  expect(vi.mocked(spawnSync).mock.lastCall?.[2]).toMatchObject({ env: { I247_HEALTH_DIRECTORY: join(temporary.path, 'i247-health-health-report-2') } });
  const summary = readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8');
  expect(summary).toContain('Attempt 2 health report');
  expect(summary).not.toContain('+ Received');
  expect(report().stages.some((stage: { name: string }) => stage.name === 'healthgate')).toBe(false);
});

it('retains the failed healthgate and avoids rescanning an attempted gate with no captured output', () => {
  passingCommand();
  const current = { ...env, GITHUB_RUN_ID: 'health-gate-failure' };
  runCiPhase('identity', current);
  runCiPhase('install', current);
  vi.mocked(spawnSync).mockReturnValue({ status: 1 } as ReturnType<typeof spawnSync>);
  expect(runCiPhase('healthgate', current)).toBe(false);
  vi.mocked(spawnSync).mockClear();
  writeFileSync(env.GITHUB_STEP_SUMMARY, '');
  expect(runCiPhase('health-summary', current)).toBe(true);
  expect(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8')).toBe('');
  expect(spawnSync).not.toHaveBeenCalled();
  expect(report().stages.at(-1)).toMatchObject({ name: 'healthgate', status: 'failed' });
});

it('runs final conformance on the merge candidate and records its tested SHA', () => {
  const merge = 'c'.repeat(40);
  const dispatch = { ...env, RUNNER_LANE: 'candidate', EXPECTED_MERGE: merge, EXPECTED_BASE: 'b'.repeat(40), EXPECTED_SHA: candidateSha,
    GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REF_NAME: 'main', GITHUB_SHA: 'b'.repeat(40), CANDIDATE_PR: '39',
    CANDIDATE_REF: 'feature', CANDIDATE_SHORT_SHA: 'aaaaaaa' };
  vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  vi.mocked(spawnSync).mockReturnValueOnce({ status: 0, stdout: merge } as ReturnType<typeof spawnSync>)
    .mockReturnValueOnce({ status: 0, stdout: JSON.stringify({ number: 39, state: 'open', base: { sha: dispatch.EXPECTED_BASE, ref: 'main' },
      merge_commit_sha: merge, head: { sha: candidateSha, ref: 'feature', repo: { full_name: 'owner/repo' } } }) } as ReturnType<typeof spawnSync>)
    .mockReturnValueOnce({ status: 0, stdout: JSON.stringify({ commit: { sha: dispatch.EXPECTED_BASE } }) } as ReturnType<typeof spawnSync>)
    .mockReturnValueOnce({ status: 0, stdout: `${dispatch.EXPECTED_BASE} ${candidateSha}\n${merge}` } as ReturnType<typeof spawnSync>)
    .mockReturnValueOnce({ status: 0, stdout: merge } as ReturnType<typeof spawnSync>)
    .mockReturnValueOnce({ status: 0, stdout: `${merge}\n${dispatch.EXPECTED_BASE} ${candidateSha}` } as ReturnType<typeof spawnSync>)
    .mockReturnValueOnce({ status: 0, stdout: ':100644 100644 ' + merge + ' ' + candidateSha + ' M\0src/main.ts\0' } as ReturnType<typeof spawnSync>)
    .mockReturnValueOnce({ status: 0, stdout: '{"workflow_runs":[]}' } as ReturnType<typeof spawnSync>);
  expect(runCiPhase('identity', dispatch)).toBe(true);
  expect(runCiPlan(dispatch)).toBe(true);
  vi.mocked(spawnSync).mockReturnValue({ status: 0, stdout: 'matrix green' } as ReturnType<typeof spawnSync>);
  expect(runCiPhase('conformance', dispatch)).toBe(true);
  expect(report()).toMatchObject({ sha: merge, stages: expect.arrayContaining([expect.objectContaining({ name: 'conformance', status: 'passed' })]) });
});

it('plans selective documentation runs with visible skips and preserves exact report identity', () => {
  passingCommand();
  runCiPhase('identity', env);
  const base = 'a'.repeat(40);
  const output = join(temporary.path, 'outputs');
  const plannedEnv = { ...env, GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_OUTPUT: output };
  vi.mocked(spawnSync).mockReturnValueOnce({ status: 0, stdout: base } as ReturnType<typeof spawnSync>)
    .mockReturnValueOnce({ status: 0, stdout: 'README.md\0' } as ReturnType<typeof spawnSync>)
    .mockReturnValueOnce({ status: 0, stdout: JSON.stringify({ workflow_runs: [{ head_sha: base, conclusion: 'success', event: 'push', head_branch: 'main' }] }) } as ReturnType<typeof spawnSync>);
  expect(runCiPlan(plannedEnv)).toBe(true);
  expect(readFileSync(output, 'utf8')).toContain('selective=true');
  const planned = report();
  expect(planned).toMatchObject({ sha: candidateSha, run: '42', attempt: '1' });
  for (const name of ['tests', 'build', 'smoke', 'healthgate', 'duplicates', 'deadcode', 'launcher', 'conformance']) {
    expect(planned.stages.find((stage: { name: string }) => stage.name === name)).toMatchObject({ status: 'skipped', diagnostic: 'skipped: documentation' });
    vi.mocked(spawnSync).mockClear();
    expect(runCiPhase(name, plannedEnv)).toBe(true);
    expect(spawnSync).not.toHaveBeenCalled();
  }
  runCiPhase('install', plannedEnv);
  runCiPhase('gates', plannedEnv);
  vi.mocked(spawnSync).mockClear();
  expect(runCiPhase('health-summary', plannedEnv)).toBe(true);
  expect(spawnSync).not.toHaveBeenCalled();
  runCiPhase('summary', plannedEnv);
  expect(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8')).toContain('skipped: documentation');
  expect(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8')).toMatch(/\| conformance \|[^\n]*skipped: documentation/);
});

it('plans full on main and reuses built smoke evidence from the full suite', () => {
  passingCommand();
  runCiPhase('identity', env);
  expect(runCiPlan(env)).toBe(true);
  expect(report().expected_stages.filter((name: string) => name === 'conformance')).toEqual(['conformance']);
  expect(report().stages.at(-1)).toMatchObject({ name: 'plan', diagnostic: 'push to main' });
  expect(runCiPhase('tests', env)).toBe(true);
  writeSmokeReport('passed');
  vi.mocked(spawnSync).mockClear();
  expect(runCiPhase('smoke', env)).toBe(true);
  expect(report().stages.at(-1)).toMatchObject({ name: 'smoke', status: 'passed', diagnostic: 'Executed in the full test suite' });
  expect(spawnSync).not.toHaveBeenCalled();
  expect(runCiPhase('launcher', env)).toBe(true);
  expect(spawnSync).toHaveBeenLastCalledWith(process.execPath, ['tests/fixtures/launcher/package-smoke.mjs'], expect.anything());
});

it('refuses built smoke evidence without current passing assertions', () => {
  passingCommand();
  const current = { ...env, GITHUB_RUN_ATTEMPT: '2' };
  expect(runCiPhase('smoke', current)).toBe(false);
  runCiPhase('identity', current);
  runCiPhase('tests', current);
  for (const report of ['invalid', JSON.stringify({ testResults: [] })]) {
    writeFileSync(join(temporary.path, 'tests.json'), report);
    expect(runCiPhase('smoke', current)).toBe(false);
  }
  writeSmokeReport('skipped');
  expect(runCiPhase('smoke', current)).toBe(false);
  expect(report().stages.at(-1)).toMatchObject({ name: 'smoke', status: 'failed' });
});

it('refuses planning against a stale or malformed identity report', () => {
  writeFileSync(join(temporary.path, 'ci-result.json'), JSON.stringify({ version: 0 }));
  expect(() => runCiPlan(env)).toThrow('CI plan requires verified candidate identity');
});

it.each(['src/cli/cli.ts', 'i247.yaml', 'tests/fixtures/conformance/scenarios/observations.json'])('requires the full matrix for a dispatched delivery candidate changing %s', path => {
  passingCommand();
  const dispatch = { ...env, GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REF_NAME: 'feature', EXPECTED_SHA: candidateSha,
    CANDIDATE_SHORT_SHA: candidateSha.slice(0, 7), CANDIDATE_REF: 'feature' };
  expect(runCiPhase('identity', dispatch)).toBe(true);
  expect(report().expected_stages).not.toContain('conformance');
  const base = 'a'.repeat(40);
  vi.mocked(spawnSync).mockReturnValueOnce({ status: 0, stdout: base } as ReturnType<typeof spawnSync>)
    .mockReturnValueOnce({ status: 0, stdout: `${path}\0` } as ReturnType<typeof spawnSync>)
    .mockReturnValueOnce({ status: 0, stdout: JSON.stringify({ workflow_runs: [{ head_sha: base, conclusion: 'success', event: 'push', head_branch: 'main' }] }) } as ReturnType<typeof spawnSync>);
  expect(runCiPlan(dispatch)).toBe(true);
  expect(report().expected_stages.filter((name: string) => name === 'conformance')).toEqual(['conformance']);
  runCiPhase('install', dispatch);
  runCiPhase('gates', dispatch);
  writeSmokeReport('passed');
  runCiPhase('smoke', dispatch);
  expect(checkResults.checkBrief(report()).status).toBe('unknown');
  // A passing unit suite and dist smoke do not establish a passing full matrix.
  vi.mocked(spawnSync).mockReturnValue({ status: 1, stderr: 'semantic output mismatch' } as ReturnType<typeof spawnSync>);
  expect(runCiPhase('conformance', dispatch)).toBe(false);
  expect(report().stages.at(-1)).toMatchObject({ name: 'conformance', status: 'failed', diagnostic: 'semantic output mismatch' });
  expect(spawnSync).toHaveBeenLastCalledWith('npm', ['run', 'conformance'], expect.anything());
  expect(checkResults.checkBrief(report()).status).toBe('failure');
});

it('lists skipped conformance and its reason in the ordinary PR report and CI summary', () => {
  passingCommand();
  const dispatch = { ...env, GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REF_NAME: 'feature', EXPECTED_SHA: candidateSha,
    CANDIDATE_SHORT_SHA: candidateSha.slice(0, 7), CANDIDATE_REF: 'feature' };
  runCiPhase('identity', dispatch);
  expect(report().expected_stages).not.toContain('conformance');
  const base = 'a'.repeat(40);
  vi.mocked(spawnSync).mockReturnValueOnce({ status: 0, stdout: base } as ReturnType<typeof spawnSync>)
    .mockReturnValueOnce({ status: 0, stdout: 'src/cli/cli.ts\0' } as ReturnType<typeof spawnSync>)
    .mockReturnValueOnce({ status: 0, stdout: JSON.stringify({ workflow_runs: [] }) } as ReturnType<typeof spawnSync>)
    .mockReturnValueOnce({ status: 1, stdout: '' } as ReturnType<typeof spawnSync>);
  expect(runCiPlan(dispatch)).toBe(true);
  expect(report().expected_stages).toContain('conformance');
  expect(report().stages.find((stage: { name: string }) => stage.name === 'conformance')).toMatchObject({ status: 'skipped', diagnostic: 'skipped: head behind main' });
  vi.mocked(spawnSync).mockClear();
  expect(runCiPhase('conformance', dispatch)).toBe(true);
  expect(spawnSync).not.toHaveBeenCalled();
  writeFileSync(dispatch.GITHUB_STEP_SUMMARY, '');
  runCiPhase('summary', dispatch);
  expect(readFileSync(dispatch.GITHUB_STEP_SUMMARY, 'utf8')).toMatch(/\| conformance \|[^\n]*skipped: head behind main/);
});

it('fails summary generation when workflow and report gate sets disagree', () => {
  passingCommand();
  runCiPhase('identity', env);
  expect(() => runCiPhase('summary', env, () => 'npm run lint')).toThrow('Workflow gate stages do not match');
  const changed = report();
  changed.stages.push({ name: 'invented', status: 'passed', duration_ms: 0, diagnostic: null, metrics: {} });
  writeFileSync(join(temporary.path, 'ci-result.json'), JSON.stringify(changed));
  expect(() => runCiPhase('summary', env)).toThrow('Unexpected CI summary stage');
});

it('renders existing batch inputs with failed and unknown stages and measured or unavailable durations', () => {
  passingCommand();
  runCiPhase('identity', env);
  const failed = report();
  failed.stages.push({ name: 'lint', status: 'failed', duration_ms: 1200, diagnostic: 'lint error', metrics: {} });
  writeFileSync(join(temporary.path, 'ci-result.json'), JSON.stringify(failed));
  const batch = '#682 #678 #684 | <untrusted>';
  runCiPhase('summary', { ...env, CANDIDATE_BATCH: batch });
  const markdown = readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8');
  expect(markdown).toContain('❌ failure: Batch PR #682 #678 #684 &#124; &lt;untrusted&gt; · aaaaaaa');
  expect(markdown).toContain('| lint | ❌ failed | 1.2 s (1200 ms) |');
  expect(markdown).toContain('| tests | ❔ unknown | — |');
  expect(markdown).toContain('Durations are measured stage execution times; — means unavailable.');
  expect(report().stages.find((stage: { name: string }) => stage.name === 'tests').status).toBe('unknown');
  expect(report().pr).toBe('');
});
