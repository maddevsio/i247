import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import { readCheckWorkflowSteps } from './check-workflow-fixture.js';
import { afterEach, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { mainPushEvidence, runMainPush } from '../../src/ci/main-push.js';

vi.mock('node:child_process', () => ({ spawnSync: vi.fn() }));
const tree = 'a'.repeat(40), commit = 'b'.repeat(40), head = 'c'.repeat(40), base = 'd'.repeat(40), merge = 'e'.repeat(40);
const env = { GITHUB_EVENT_NAME: 'push', GITHUB_REF_NAME: 'main', GITHUB_SHA: commit, GITHUB_REPOSITORY: 'owner/repo' };
const evidence = { pr: 10, head, expectedBase: base, testedMerge: merge, mergeCommit: commit, actualTree: tree, testedTree: tree, status: 'matched' };
const title = `PR #10 · merge ${merge.slice(0, 7)} · head ${head.slice(0, 7)} · base ${base.slice(0, 7)} · Checks`;
const claim = `Verify candidate identity · PR #10 · merge ${merge} · head ${head} · base ${base} · Checks`;
const pull = { number: 10, merge_commit_sha: commit, merged_at: '2026-11-14', body: 'Closes #482' };
const run = { id: 123, run_attempt: 2, display_title: title, conclusion: 'success' };
const step = { name: claim, conclusion: 'success' };
const conformance = { name: 'Run conformance matrix', conclusion: 'success' };
const job = { name: 'check', conclusion: 'success', steps: [step, conformance] };
const body = (value: unknown) => ({ body: '<!-- project-24-7:metadata:start -->\n```json\n' + JSON.stringify({ deliveryVerification: value }) + '\n```\n<!-- project-24-7:metadata:end -->' });
function fixture(overrides: Record<string, unknown> = {}) {
  const responses: Record<string, unknown> = {
    tree, tested: { sha: merge, commit: { tree: { sha: tree } } }, pulls: [pull], issue: body(evidence), runs: { workflow_runs: [run] }, jobs: { jobs: [job] }, ...overrides,
  };
  const execute = vi.fn((command: string, args: string[]) => {
    const path = args.at(-1)!;
    let key;
    if (path in responses) key = path;
    else if (command === 'git') key = 'tree';
    else if (path.endsWith(`/commits/${merge}`)) key = 'tested';
    else if (path.endsWith('/pulls')) key = 'pulls';
    else if (path.includes('/issues/')) key = 'issue';
    else if (path.endsWith('/jobs')) key = 'jobs';
    else key = 'runs';
    return { status: 0, stdout: key === 'tree' ? String(responses[key]) : JSON.stringify(responses[key]) };
  });
  return execute;
}
afterEach(() => vi.clearAllMocks());
it.each([
  { jobs: [job] },
  { jobs: [{ ...job, steps: [step] }, { name: 'conformance', conclusion: 'success', steps: [conformance] }] },
])('short-passes the green merge tree before delivery evidence exists (%#)', jobs => {
  const execute = fixture({ issue: body(undefined), pulls: [], jobs });
  expect(mainPushEvidence(env, execute)).toBe('https://github.com/owner/repo/actions/runs/123/attempts/2');
  expect(execute.mock.calls.at(-1)?.[1]).toEqual(['api', `repos/owner/repo/commits/${merge}`]);
});
it('short-passes a verified batch candidate tree and logs its run', () => {
  const batch = { ...run, head_branch: `i247/batch/${merge}`, head_sha: merge,
    display_title: `i247/batch/${merge} · ${merge.slice(0, 7)} · Checks` };
  const jobs = { jobs: [{ ...job, steps: [{ name: 'Verify candidate identity', conclusion: 'success' }, conformance] }] };
  const directory = mkdtempSync(join(tmpdir(), 'batch-push-'));
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  try {
    const execute = fixture({ runs: { workflow_runs: [batch] }, jobs, pulls: [] });
    vi.mocked(spawnSync).mockImplementation(execute as unknown as typeof spawnSync);
    const output = join(directory, 'output'), summary = join(directory, 'summary');
    runMainPush({ ...env, GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: summary });
    expect(readFileSync(output, 'utf8')).toContain('shortpass=true\n');
    expect(log).toHaveBeenCalledWith('Delivered tree verified: short-pass using https://github.com/owner/repo/actions/runs/123/attempts/2');
    expect(execute.mock.calls.at(-1)?.[1]).toEqual(['api', `repos/owner/repo/commits/${merge}`]);
    expect(mainPushEvidence(env, fixture({ runs: { workflow_runs: [batch] }, jobs,
      tested: { sha: merge, commit: { tree: { sha: base } } }, pulls: [] }))).toBeNull();
    for (const invalid of [{ ...batch, head_sha: undefined }, { ...batch, head_sha: 'bad' }, { ...batch, head_branch: 'other' }]) {
      expect(mainPushEvidence(env, fixture({ runs: { workflow_runs: [invalid] }, jobs }))).toBeNull();
    }
  } finally { log.mockRestore(); rmSync(directory, { recursive: true, force: true }); }
});
it('reuses recorded matching trees only when the commit observation is unavailable', () => {
  expect(mainPushEvidence(env, fixture({ tested: null }))).toBe('https://github.com/owner/repo/actions/runs/123/attempts/2');
  for (const tested of [{ sha: merge, commit: { tree: { sha: base } } },
    { sha: head, commit: { tree: { sha: tree } } }, { sha: merge, commit: { tree: { sha: 'bad' } } }]) {
    const result = mainPushEvidence(env, fixture({ tested }));
    expect(result).toBe(tested.sha === merge && tested.commit.tree.sha === base ? null : 'https://github.com/owner/repo/actions/runs/123/attempts/2');
  }
  expect(mainPushEvidence(env, fixture({ tree: 'unknown' }))).toBeNull();
});
it('requires the fallback record to name the same green tuple', () => {
  for (const value of [{ ...evidence, pr: 11 }, { ...evidence, testedMerge: head }, { ...evidence, head: base }, { ...evidence, expectedBase: head }]) {
    expect(mainPushEvidence(env, fixture({ tested: null, pulls: [{ ...pull, number: value.pr }], issue: body(value) }))).toBeNull();
  }
});
it('retains full verification for other events and refs without reading evidence', () => {
  const execute = fixture();
  expect(mainPushEvidence({ ...env, GITHUB_EVENT_NAME: 'workflow_dispatch' }, execute)).toBeNull();
  expect(mainPushEvidence({ ...env, GITHUB_REF_NAME: 'feature' }, execute)).toBeNull();
  expect(execute).not.toHaveBeenCalled();
});
it('falls back for missing, mismatched or unavailable delivery evidence', () => {
  for (const value of [undefined, { ...evidence, status: 'pending' }, { ...evidence, status: 'mismatch' },
    { ...evidence, pr: 11 }, { ...evidence, mergeCommit: head }, { ...evidence, testedMerge: 'bad' },
    { ...evidence, actualTree: base }, { ...evidence, testedTree: base }]) {
    expect(mainPushEvidence(env, fixture({ tested: null, issue: body(value) }))).toBeNull();
  }
  for (const issue of [{ body: '' }, { body: '<!-- project-24-7:metadata:start -->\n<!-- project-24-7:metadata:end -->' }, { body: 'invalid', extra: true }]) {
    expect(mainPushEvidence(env, fixture({ tested: null, issue }))).toBeNull();
  }
  expect(mainPushEvidence(env, () => ({ status: 1, stdout: '' }))).toBeNull();
  expect(mainPushEvidence(env, () => { throw new Error('offline'); })).toBeNull();
});
it('requires a delivered PR and canonical closing reference', () => {
  for (const item of [{ ...pull, merge_commit_sha: head }, { ...pull, merged_at: null }, { ...pull, body: '' }]) {
    expect(mainPushEvidence(env, fixture({ tested: null, pulls: [item] }))).toBeNull();
  }
});
it('requires green workflow and exact merge identity in the successful check job', () => {
  for (const item of [{ ...run, conclusion: 'failure' }, { ...run, display_title: 'ordinary head check' }]) {
    expect(mainPushEvidence(env, fixture({ runs: { workflow_runs: [item] } }))).toBeNull();
  }
  for (const item of [{ ...job, name: 'other' }, { ...job, conclusion: 'failure' },
    { ...job, steps: [{ ...step, name: 'Verify candidate identity' }, conformance] }, { ...job, steps: [{ ...step, conclusion: 'failure' }, conformance] }]) {
    expect(mainPushEvidence(env, fixture({ jobs: { jobs: [item] } }))).toBeNull();
  }
});
it('publishes the workflow decision and reused verification link', () => {
  const directory = mkdtempSync(join(tmpdir(), 'main-push-'));
  try {
    const output = join(directory, 'output'), summary = join(directory, 'summary');
    vi.mocked(spawnSync).mockImplementation(fixture() as unknown as typeof spawnSync);
    expect(runMainPush({ ...env, GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: summary })).toBe(true);
    expect(readFileSync(output, 'utf8')).toBe('shortpass=true\ncoverage_source=https://github.com/owner/repo/actions/runs/123/attempts/2\n');
    expect(readFileSync(summary, 'utf8')).toContain('[merge-result run](https://github.com/owner/repo/actions/runs/123/attempts/2)');
    runMainPush({ ...env, GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_OUTPUT: output });
    expect(readFileSync(output, 'utf8')).toContain('shortpass=false\n');
    vi.mocked(spawnSync).mockReturnValue({ status: null, stdout: '', error: new Error('ETIMEDOUT') } as ReturnType<typeof spawnSync>);
    expect(runMainPush({ ...env, GITHUB_OUTPUT: output })).toBe(true);
    expect(readFileSync(output, 'utf8').trim().split('\n').slice(2)).toEqual(['shortpass=false', 'coverage_source=', 'shortpass=false', 'coverage_source=']);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
it('keeps identity position and excludes all expensive steps on a short pass', () => {
  const workflow = readFileSync('.github/workflows/check.yml', 'utf8');
  const steps = workflow.split(/^ {2}tests:/m)[0]!.split(/^ {6}- /m).slice(1);
  expect(steps[3]).toContain('Verify candidate identity');
  expect(steps[4]).toContain('name: Validate candidate workflows');
  expect(steps[4]).toContain('"$tool/actionlint" -shellcheck= .github/workflows/*.yml');
  const decision = steps.findIndex(item => item.includes('id: delivered'));
  expect(steps[5]).toContain('name: Free disk before checks');
  expect(decision).toBe(6);
  expect(steps[decision]).not.toContain('continue-on-error:');
  for (const item of steps.slice(decision + 1, -1)) expect(item).toContain("if: steps.delivered.outputs.shortpass != 'true'");
});
it.each([
  ['x86_64', 'linux_amd64', '8aca8db96f1b94770f1b0d72b6dddcb1ebb8123cb3712530b08cc387b349a3d8'],
  ['aarch64', 'linux_arm64', '325e971b6ba9bfa504672e29be93c24981eeb1c07576d730e9f7c8805afff0c6'],
  ['riscv64', '', ''],
])('selects the pinned actionlint release for %s or refuses before downloading', async (arch, platform, checksum) => {
  const { spawnSync: spawnShell } = await vi.importActual<typeof import('node:child_process')>('node:child_process');
  const script = readCheckWorkflowSteps().find(step => step.name === 'Validate candidate workflows')?.run;
  if (!script) throw new Error('Missing workflow validation command');
  const result = spawnShell('bash', ['-c', `
    uname() { test "$1" = -m; echo '${arch}'; }
    mktemp() { echo /controlled/actionlint; }
    curl() { printf 'download %s\\n' "$*"; }
    sha256sum() { cat; }
    tar() { exit 0; }
    ${script}
  `], { encoding: 'utf8', env: { ...process.env, RUNNER_TEMP: '/controlled' } });
  if (platform) {
    expect(result.status).toBe(0);
    expect(result.stdout).toContain(`https://github.com/rhysd/actionlint/releases/download/v1.7.12/actionlint_1.7.12_${platform}.tar.gz`);
    expect(result.stdout).toContain(`${checksum}  /controlled/actionlint/actionlint.tar.gz`);
  } else {
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(`Unsupported actionlint runner architecture: ${arch}`);
    expect(result.stdout).toBe('');
  }
});

function intermediateBatchFixture() {
  const batch = { ...run, head_branch: `i247/batch/${merge}`, head_sha: merge,
    display_title: `i247/batch/${merge} · eeeeeee · Checks` };
  return fixture({ runs: { workflow_runs: Array.from({ length: 100 }, (_, id) => ({ ...batch, id })) },
    jobs: { jobs: [{ ...job, steps: [{ name: 'Verify candidate identity', conclusion: 'success' }, conformance] }] },
    tested: { sha: merge, commit: { tree: { sha: base } } }, pulls: [] });
}
it('bounds the empty-input intermediate batch search and publishes full-CI fallback', () => {
  const directory = mkdtempSync(join(tmpdir(), 'intermediate-push-'));
  const execute = intermediateBatchFixture();
  vi.mocked(spawnSync).mockImplementation(execute as unknown as typeof spawnSync);
  try {
    const output = join(directory, 'output');
    expect(runMainPush({ ...env, EXPECTED_SHA: '', EXPECTED_MERGE: '', EXPECTED_BASE: '',
      CANDIDATE_REF: '', CANDIDATE_PR: '', CANDIDATE_SHORT_SHA: '', GITHUB_OUTPUT: output })).toBe(true);
    expect(readFileSync(output, 'utf8')).toBe('shortpass=false\ncoverage_source=\n');
    expect(execute).toHaveBeenCalledTimes(8);
    expect(spawnSync).toHaveBeenCalledWith('gh', expect.any(Array), expect.objectContaining({
      timeout: asymmetric.any(Number), killSignal: 'SIGKILL', stdio: ['ignore', 'pipe', 'pipe'],
    }));
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
it('shares a ten-second deadline across subprocesses and stops before another lookup', () => {
  let now = 0;
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
  const execute = intermediateBatchFixture();
  const timed = vi.fn((command: string, args: string[], timeout: number) => {
    expect(timeout).toBe(Math.min(3000, 10000 - now));
    now += 2500;
    return execute(command, args);
  });
  try {
    expect(mainPushEvidence(env, timed)).toBeNull();
    expect(timed).toHaveBeenCalledTimes(4);
  } finally { clock.mockRestore(); }
});
it('covers an intermediate batch prefix only inside the verified factory merge chain', () => {
  const batch = { ...run, head_branch: `i247/batch/${merge}`, head_sha: merge,
    display_title: `i247/batch/${merge} · eeeeeee · Checks` };
  const jobs = { jobs: [{ ...job, steps: [{ name: 'Verify candidate identity', conclusion: 'success' }, conformance] }] };
  const factoryCommit = (sha: string, value: string, parent: string) => ({ sha,
    commit: { message: 'i247 merge-result PR #10\n', tree: { sha: value } }, parents: [{ sha: parent }, { sha: head }] });
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  const settings = { runs: { workflow_runs: [batch] }, jobs, tested: factoryCommit(merge, base, head),
    [`repos/owner/repo/commits/${head}`]: factoryCommit(head, tree, commit), pulls: [] };
  try {
    const execute = fixture(settings);
    expect(mainPushEvidence(env, execute)).toBe('https://github.com/owner/repo/actions/runs/123/attempts/2');
    expect(execute).toHaveBeenCalledTimes(5);
    expect(log).toHaveBeenCalledWith('Covered by batch candidate https://github.com/owner/repo/actions/runs/123/attempts/2');
    for (const invalid of [factoryCommit(base, tree, commit),
      { ...factoryCommit(head, tree, commit), commit: { message: 'ordinary merge', tree: { sha: tree } } },
      { ...factoryCommit(head, tree, commit), parents: [{ sha: commit }] }, factoryCommit(head, base, 'bad')]) {
      expect(mainPushEvidence(env, fixture({ ...settings, [`repos/owner/repo/commits/${head}`]: invalid }))).toBeNull();
    }
  } finally { log.mockRestore(); }
});

it.each(['success', 'skipped'])('requires full conformance before reusing merge verification (%s)', conclusion => {
  const jobs = { jobs: [{ ...job, steps: [step, { ...conformance, conclusion }] }] };
  const result = mainPushEvidence(env, fixture({ jobs }));
  expect(result).toBe(conclusion === 'success' ? 'https://github.com/owner/repo/actions/runs/123/attempts/2' : null);
});

it('checks the first page before fetching older runs and skips a repeated attempt', () => {
  const path = 'repos/owner/repo/actions/workflows/check.yml/runs?event=workflow_dispatch&status=success&per_page=10&page=';
  const earlier = { ...run, id: 456 };
  const execute = fixture({
    [path + '1']: { workflow_runs: [earlier, ...Array.from({ length: 9 }, () => ({ ...run, display_title: 'ordinary' }))] },
    [path + '2']: { workflow_runs: [earlier, run] },
    'repos/owner/repo/actions/runs/456/attempts/2/jobs': { jobs: [] },
  });
  expect(mainPushEvidence(env, execute)).toBe('https://github.com/owner/repo/actions/runs/123/attempts/2');
  expect(execute.mock.calls.slice(1).map(([, args]) => args[1])).toEqual([
    path + '1', 'repos/owner/repo/actions/runs/456/attempts/2/jobs', path + '2',
    'repos/owner/repo/actions/runs/123/attempts/2/jobs', `repos/owner/repo/commits/${merge}`,
  ]);
});

it('applies configured timeouts and explains invalid values and timed out calls', () => {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  const execute = vi.fn(() => ({
    status: null, stdout: '', error: Object.assign(new Error(), { code: 'ETIMEDOUT' }),
  }));
  const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
  try {
    const configured = { ...env, CI_MAIN_PUSH_CALL_TIMEOUT_MS: '200', CI_MAIN_PUSH_SEARCH_TIMEOUT_MS: '100' };
    expect(mainPushEvidence(configured, execute)).toBeNull();
    expect(execute).toHaveBeenLastCalledWith('git', expect.any(Array), 100);
    expect(log).toHaveBeenCalledWith('Main push full checks: per-call timeout');
    execute.mockClear();
    for (const invalid of [
      { CI_MAIN_PUSH_CALL_TIMEOUT_MS: 'abc' },
      { CI_MAIN_PUSH_CALL_TIMEOUT_MS: '0' },
      { CI_MAIN_PUSH_SEARCH_TIMEOUT_MS: '45001' },
    ]) {
      expect(mainPushEvidence({ ...configured, ...invalid }, execute)).toBeNull();
    }
    expect(execute).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith('Main push full checks: invalid timeout configuration (expected integer 1–45000 ms)');
    clock.mockReturnValueOnce(0).mockReturnValue(100);
    expect(mainPushEvidence(configured, execute)).toBeNull();
    expect(log).toHaveBeenCalledWith('Main push full checks: search timeout');
    expect(execute).not.toHaveBeenCalled();
  } finally { clock.mockRestore(); log.mockRestore(); }
});

it('reports a per-call timeout when fetching a candidate tree', () => {
  const execute = fixture({ pulls: [] });
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  try {
    expect(mainPushEvidence(env, (command, args) => args.at(-1)?.endsWith(`/commits/${merge}`)
      ? { status: null, stdout: '', error: Object.assign(new Error(), { code: 'ETIMEDOUT' }) }
      : execute(command, args))).toBeNull();
    expect(log).toHaveBeenCalledWith('Main push full checks: per-call timeout');
  } finally { log.mockRestore(); }
});

it('distinguishes malformed API evidence from a search with no verified match', () => {
  const execute = fixture({ runs: { workflow_runs: [] } });
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  try {
    expect(mainPushEvidence({ ...env, CI_MAIN_PUSH_CALL_TIMEOUT_MS: '', CI_MAIN_PUSH_SEARCH_TIMEOUT_MS: '' }, execute)).toBeNull();
    expect(log).toHaveBeenCalledWith('Main push full checks: no matching verified run');
    expect(mainPushEvidence(env, (command, args) => command === 'gh'
      ? { status: 0, stdout: 'not JSON' } : execute(command, args))).toBeNull();
    expect(log).toHaveBeenCalledWith('Main push full checks: unavailable API or commit evidence');
  } finally { log.mockRestore(); }
});

it.each([true, false])('refreshes delayed conformance evidence on the same attempt (settled: %s)', settled => {
  const pending = { jobs: [{ ...job, steps: [step, { ...conformance, conclusion: null }] }] };
  const execute = fixture({ jobs: { jobs: [job] } });
  const path = 'repos/owner/repo/actions/runs/123/attempts/2/jobs';
  let reads = 0;
  const result = mainPushEvidence(env, (command, args) => {
    if (args.at(-1) === path && (++reads === 1 || !settled)) return { status: 0, stdout: JSON.stringify(pending) };
    return execute(command, args);
  });
  expect(reads).toBe(2);
  expect(result).toBe(settled ? 'https://github.com/owner/repo/actions/runs/123/attempts/2' : null);
});
