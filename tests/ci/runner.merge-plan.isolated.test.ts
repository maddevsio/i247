import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import { afterEach, expect, it, vi } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runCiPhase } from '../../src/ci/runner.js';
import { runCiPlan } from '../../src/ci/plan-runner.js';
import { parseCheckResult } from '../../src/quality/check-result.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';

vi.mock('node:child_process', () => ({ spawnSync: vi.fn() }));
afterEach(() => { vi.restoreAllMocks(); vi.mocked(spawnSync).mockReset(); });

const temporary = temporaryDirectory('merge-plan-');
const head = 'a'.repeat(40), base = 'b'.repeat(40), merge = 'c'.repeat(40);
const output = join(temporary.path, 'output');
const env = { RUNNER_TEMP: temporary.path, GITHUB_STEP_SUMMARY: join(temporary.path, 'summary'), GITHUB_OUTPUT: output,
  GITHUB_REPOSITORY: 'owner/repo', GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REF_NAME: 'main',
  GITHUB_SHA: base, GITHUB_RUN_ID: '42', GITHUB_RUN_ATTEMPT: '1', EXPECTED_MERGE: merge,
  EXPECTED_BASE: base, EXPECTED_SHA: head, CANDIDATE_PR: '17', CANDIDATE_REF: 'feature', CANDIDATE_SHORT_SHA: head.slice(0, 7) };
const path = join(temporary.path, 'ci-result.json');
function report() {
  const result = parseCheckResult(JSON.parse(readFileSync(path, 'utf8')), { sha: merge, run: '42', attempt: '1' });
  if (!result) throw new Error('Invalid CI merge-plan report');
  return result;
}

function planConfigChange() {
  vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  vi.mocked(spawnSync).mockImplementation((command, args) => {
    let stdout = '';
    if (command === 'git') {
      const show = args?.includes('--format=%H%n%P') ? `${merge}\n${base} ${head}` : `${base} ${head}\n${merge}`;
      const gitOutputs: Record<string, string> = {
        'rev-parse': merge, show, 'merge-tree': merge, diff: `:100644 100644 ${base} ${merge} M\0i247.yaml\0`,
      };
      stdout = gitOutputs[args![0]] ?? '';
    } else if (command === 'gh') {
      stdout = JSON.stringify({ number: 17, state: 'open', base: { sha: base, ref: 'main' },
        merge_commit_sha: merge, head: { sha: head, ref: 'feature', repo: { full_name: 'owner/repo' } },
        workflow_runs: [{ head_sha: base, head_branch: 'main', event: 'push', conclusion: 'success' }] });
    }
    return { status: 0, stdout } as ReturnType<typeof spawnSync>;
  });
  expect(runCiPhase('identity', env)).toBe(true);
  expect(runCiPlan(env)).toBe(true);
  expect(runCiPhase('install', env)).toBe(true);
}

it('runs offline schema validation and retains its result on the exact merge attempt', () => {
  planConfigChange();
  expect(readFileSync(output, 'utf8')).toContain('selective=true\nconformance=false');
  expect(runCiPhase('organisation', env)).toBe(true);
  expect(spawnSync).toHaveBeenLastCalledWith(process.execPath,
    ['--import', 'tsx', '--input-type=module', '-e', expect.stringContaining('readTrackedConfig'), 'i247.yaml', 'i247.bootstrap.yaml'], expect.anything());
  vi.mocked(spawnSync).mockClear();
  expect(runCiPhase('typecheck', env)).toBe(true);
  expect(runCiPhase('tests', env)).toBe(true);
  expect(spawnSync).not.toHaveBeenCalled();
  expect(runCiPhase('summary', env)).toBe(true);
  expect(report()).toMatchObject({ sha: merge, pr: '17', run: '42', attempt: '1' });
  expect(report().expected_stages).not.toContain('typecheck');
  expect(report().stages).toContainEqual(expect.objectContaining({ name: 'plan', metrics: asymmetric.objectContaining({ pr: '17', head, base, merge }) }));
});

it('propagates configuration failure through the command and merge verification', () => {
  planConfigChange();
  vi.mocked(spawnSync).mockReturnValueOnce({ status: 1, stderr: 'invalid configuration' } as ReturnType<typeof spawnSync>);
  expect(runCiPhase('organisation', env)).toBe(false);
  expect(runCiPhase('summary', env)).toBe(false);
  expect(report().stages).toContainEqual(expect.objectContaining({ name: 'configuration', status: 'failed', diagnostic: 'invalid configuration' }));
});

it.each(['head', 'base', 'merge', 'pr', 'run', 'attempt', 'phases', 'missing stage', 'missing plan', 'expected stages', 'skip reason', 'unexpected pass'])('refuses %s disagreement in the merge report', field => {
  planConfigChange();
  expect(runCiPhase('organisation', env)).toBe(true);
  const value = report();
  switch (field) {
    case 'missing stage':
    case 'missing plan': {
      const omitted = field === 'missing stage' ? 'configuration' : 'plan';
      value.stages = value.stages.filter(stage => stage.name !== omitted);
      break;
    }
    case 'expected stages': value.expected_stages.pop(); break;
    case 'skip reason': value.stages.find(stage => stage.name === 'tests')!.diagnostic = 'skipped: custom'; break;
    case 'unexpected pass': value.stages.find(stage => stage.name === 'tests')!.status = 'passed'; break;
    case 'run':
    case 'attempt': value[field] = 'wrong'; break;
    default: value.stages.find(stage => stage.name === 'plan')!.metrics[field] = 'wrong';
  }
  writeFileSync(path, JSON.stringify(value));
  expect(runCiPhase('summary', env)).toBe(false);
  expect(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8')).toContain('Required check plan evidence is incomplete or incompatible');
});

it('refuses planning after candidate identity verification fails', () => {
  vi.mocked(spawnSync).mockReturnValueOnce({
    pid: 1, output: [], signal: null, status: 0, stdout: 'wrong-sha', stderr: '',
  });
  expect(runCiPhase('identity', env)).toBe(false);
  expect(() => runCiPlan(env)).toThrow('CI plan requires verified candidate identity');
});

it.each(['passed', 'failed', 'missing', 'wrong attempt'] as const)('summarizes %s parallel evidence from the exact attempt', scenario => {
  planConfigChange();
  const entry = report();
  const complete = entry.expected_stages.map(name => ({
    name, status: 'passed' as const, duration_ms: 1, diagnostic: null, metrics: {},
  }));
  const planned = entry.stages.find(stage => stage.name === 'plan')!;
  const names = ['tests', 'build', 'smoke', 'launcher', 'conformance'];
  entry.stages = complete.filter(stage => !names.includes(stage.name)).map(stage => stage.name === 'plan' ? planned : stage);
  const directory = join(temporary.path, `branches-${scenario}`);
  for (const branch of ['tests', 'conformance']) {
    const target = join(directory, branch);
    mkdirSync(target, { recursive: true });
    if (scenario === 'missing' && branch === 'conformance') continue;
    const stages = complete.filter(stage => names.includes(stage.name) && (stage.name === 'conformance') === (branch === 'conformance'))
      .map(stage => scenario === 'failed' && stage.name === 'conformance' ? { ...stage, status: 'failed', diagnostic: 'matrix failed' } : stage);
    writeFileSync(join(target, 'ci-result.json'), JSON.stringify({
      ...entry, attempt: scenario === 'wrong attempt' && branch === 'conformance' ? '2' : entry.attempt,
      stages: [planned, ...stages],
    }));
  }
  writeFileSync(path, JSON.stringify(entry));
  expect(runCiPhase('branch-metrics', env)).toBe(true);
  expect(runCiPhase('summary', { ...env, EXPECTED_MERGE: '', GITHUB_SHA: merge, I247_PARALLEL_REPORT_DIR: directory })).toBe(scenario === 'passed');
  expect(report().stages.find(stage => stage.name === 'conformance')).toMatchObject({
    status: { passed: 'passed', failed: 'failed', missing: 'unknown', 'wrong attempt': 'unknown' }[scenario],
    duration_ms: scenario === 'passed' || scenario === 'failed' ? 1 : null,
  });
});
