import * as budgetFixtures from '../fixtures/github-budget.js';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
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

it('runs final conformance on the merge candidate and records its tested SHA', () => {
  const merge = 'c'.repeat(40);
  const dispatch = { ...env, EXPECTED_MERGE: merge, EXPECTED_BASE: 'b'.repeat(40), EXPECTED_SHA: candidateSha,
    GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REF_NAME: 'feature', CANDIDATE_PR: '39',
    CANDIDATE_REF: 'feature', CANDIDATE_SHORT_SHA: 'aaaaaaa' };
  vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  vi.mocked(spawnSync).mockReturnValueOnce({ status: 0, stdout: merge } as ReturnType<typeof spawnSync>)
    .mockReturnValueOnce({ status: 0, stdout: JSON.stringify({ number: 39, state: 'open', base: { sha: dispatch.EXPECTED_BASE },
      merge_commit_sha: merge, head: { sha: candidateSha, ref: 'feature', repo: { full_name: 'owner/repo' } } }) } as ReturnType<typeof spawnSync>);
  expect(runCiPhase('identity', dispatch)).toBe(true);
  expect(report()).toMatchObject({ sha: merge, expected_stages: expect.arrayContaining(['conformance']) });
  vi.mocked(spawnSync).mockReturnValue({ status: 0, stdout: 'matrix green' } as ReturnType<typeof spawnSync>);
  expect(runCiPhase('conformance', dispatch)).toBe(true);
  expect(report().stages.at(-1)).toMatchObject({ name: 'conformance', status: 'passed' });
});
