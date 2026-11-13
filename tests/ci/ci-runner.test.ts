import * as budgetFixtures from '../fixtures/github-budget.js';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { runCiPlan } from '../../src/ci/ci-plan-runner.js';
import { runCiPhase } from '../../src/ci/ci-runner.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { candidateSha } from '../fixtures/fixture.js';

vi.mock('node:child_process', () => ({ spawnSync: vi.fn() }));
const temporary = temporaryDirectory('ci-runner-');
const env = { RUNNER_TEMP: temporary.path, GITHUB_SHA: candidateSha, GITHUB_RUN_ID: '42', GITHUB_RUN_ATTEMPT: '1',
  GITHUB_REF_NAME: 'main', GITHUB_REPOSITORY: 'owner/repo', GITHUB_EVENT_NAME: 'push', GITHUB_STEP_SUMMARY: join(temporary.path, 'summary.md') };
const report = () => JSON.parse(readFileSync(join(temporary.path, 'ci-result.json'), 'utf8'));
afterEach(() => { vi.restoreAllMocks(); vi.mocked(spawnSync).mockReset(); });

it('runs and persists phases, skips after failure, and always summarizes early or partial execution', () => {
  passingCommand();
  expect(runCiPhase('identity', env)).toBe(true);
  expect(report().pr).toBe('');
  const dispatch = { ...env, GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REF_NAME: 'feature', EXPECTED_SHA: candidateSha,
    CANDIDATE_PR: '39', CANDIDATE_SHORT_SHA: candidateSha.slice(0, 7), CANDIDATE_REF: 'feature' };
  vi.mocked(spawnSync).mockReturnValueOnce({ status: 0, stdout: candidateSha } as ReturnType<typeof spawnSync>)
    .mockReturnValueOnce({ status: 0, stdout: JSON.stringify({ number: 39, state: 'open', head: { sha: candidateSha, ref: 'feature', repo: { full_name: 'owner/repo' } } }) } as ReturnType<typeof spawnSync>);
  expect(budgetFixtures.assertBudget('preinstall dispatch identity', () => runCiPhase('identity', dispatch))).toBe(true);
  expect(report().pr).toBe('39');
  runCiPhase('identity', env);
  expect(runCiPhase('install', env)).toBe(true);
  vi.mocked(spawnSync).mockReturnValue({ status: 0, stdout: 'real command output', stderr: 'notes' } as ReturnType<typeof spawnSync>);
  expect(runCiPhase('gates', env)).toBe(true);
  expect(runCiPhase('conformance', env)).toBe(true);
  expect(runCiPhase('summary', env)).toBe(true);
  expect(report().stages.every((stage: { status: string }) => stage.status === 'passed')).toBe(true);
  expect(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8')).toContain('✅ success');
  const calls = vi.mocked(spawnSync).mock.calls;
  expect(calls.some(call => call[1]?.includes('--reporter=json'))).toBe(true);
  expect(calls.at(-1)![2]).toMatchObject({ env: { GITHUB_STEP_SUMMARY: '' } });
  vi.mocked(spawnSync).mockReturnValue({ status: 0, stdout: candidateSha } as ReturnType<typeof spawnSync>);
  runCiPhase('identity', env);
  vi.mocked(spawnSync).mockReturnValue({ status: 1 } as ReturnType<typeof spawnSync>);
  expect(runCiPhase('install', env)).toBe(false);
  runCiPhase('summary', env);
  expect(report().stages.slice(0, 3)).toMatchObject([{ status: 'passed' }, { name: 'install', status: 'failed', diagnostic: 'Diagnostic unavailable' }, { status: 'unknown' }]);
  vi.mocked(spawnSync).mockReturnValue({ status: 0, stdout: 'wrong-sha' } as ReturnType<typeof spawnSync>);
  expect(runCiPhase('identity', env)).toBe(false);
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
  expect(() => runCiPhase('conformance', { ...env, GITHUB_EVENT_NAME: 'workflow_dispatch' })).toThrow('Unknown CI phase');
  expect(() => runCiPhase('conformance', { ...env, GITHUB_REF_NAME: 'feature' })).toThrow('Unknown CI phase');
  vi.stubEnv('RUNNER_TEMP', temporary.path);
  vi.mocked(spawnSync).mockReturnValueOnce({ status: 0, stdout: 'wrong-sha' } as ReturnType<typeof spawnSync>);
  expect(runCiPhase('identity')).toBe(false);
  vi.unstubAllEnvs();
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

it('appends health output through the same safe fence renderer without interpreting tool text', () => {
  const output = '- Expected\n+ Received\n  <source> | & `name`\n```\n`````\n  aligned ^\n';
  writeFileSync(join(temporary.path, 'health.log'), output);
  writeFileSync(env.GITHUB_STEP_SUMMARY, 'Existing summary\n');
  expect(runCiPhase('health-summary', env)).toBe(true);
  const summary = readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8');
  expect(summary).toBe(['Existing summary\n', '## Source health and complexity (report only)', '',
    'The required dead-code gate scans the repository; this report scans src. See docs/code-quality.md.', '',
    '<details><summary>jscpd report</summary>', '', '``````', output, '``````', '</details>', ''].join('\n'));
  expect(spawnSync).not.toHaveBeenCalled();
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
  for (const name of ['tests', 'build', 'smoke', 'healthgate', 'duplicates', 'deadcode']) {
    expect(planned.stages.find((stage: { name: string }) => stage.name === name)).toMatchObject({ status: 'skipped', diagnostic: 'skipped: documentation' });
    vi.mocked(spawnSync).mockClear();
    expect(runCiPhase(name, plannedEnv)).toBe(true);
    expect(spawnSync).not.toHaveBeenCalled();
  }
  runCiPhase('install', plannedEnv);
  runCiPhase('gates', plannedEnv);
  runCiPhase('summary', plannedEnv);
  expect(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8')).toContain('skipped: documentation');
});

it('plans full on main and executes the built-verb smoke', () => {
  passingCommand();
  runCiPhase('identity', env);
  expect(runCiPlan(env)).toBe(true);
  expect(report().stages.at(-1)).toMatchObject({ name: 'plan', diagnostic: 'push to main' });
  expect(runCiPhase('smoke', env)).toBe(true);
  expect(spawnSync).toHaveBeenLastCalledWith('npm', ['exec', '--', 'vitest', 'run', 'tests/main.black-box-smoke.test.ts', '--coverage=false'], expect.anything());
});

it('refuses planning against a stale or malformed identity report', () => {
  writeFileSync(join(temporary.path, 'ci-result.json'), JSON.stringify({ version: 0 }));
  expect(() => runCiPlan(env)).toThrow('CI plan requires verified candidate identity');
});
