import { afterEach, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { mainPushEvidence, runMainPush } from '../../src/ci/ci-main-push.js';

vi.mock('node:child_process', () => ({ spawnSync: vi.fn() }));
const tree = 'a'.repeat(40), commit = 'b'.repeat(40), head = 'c'.repeat(40), base = 'd'.repeat(40), merge = 'e'.repeat(40);
const env = { GITHUB_EVENT_NAME: 'push', GITHUB_REF_NAME: 'main', GITHUB_SHA: commit, GITHUB_REPOSITORY: 'owner/repo' };
const evidence = { pr: 10, head, expectedBase: base, testedMerge: merge, mergeCommit: commit, actualTree: tree, testedTree: tree, status: 'matched' };
const title = `PR #10 · merge ${merge.slice(0, 7)} · head ${head.slice(0, 7)} · base ${base.slice(0, 7)} · Checks`;
const claim = `Verify candidate identity · PR #10 · merge ${merge} · head ${head} · base ${base} · Checks`;
const pull = { number: 10, merge_commit_sha: commit, merged_at: '2026-11-14', body: 'Closes #482' };
const run = { id: 123, run_attempt: 2, display_title: title, conclusion: 'success' };
const step = { name: claim, conclusion: 'success' };
const job = { name: 'check', conclusion: 'success', steps: [step] };
const body = (value: unknown) => ({ body: '<!-- project-24-7:metadata:start -->\n```json\n' + JSON.stringify({ deliveryVerification: value }) + '\n```\n<!-- project-24-7:metadata:end -->' });
function fixture(overrides: Record<string, unknown> = {}) {
  const responses: Record<string, unknown> = {
    tree, tested: { sha: merge, commit: { tree: { sha: tree } } }, pulls: [pull], issue: body(evidence), runs: { workflow_runs: [run] }, jobs: { jobs: [job] }, ...overrides,
  };
  const execute = vi.fn((command: string, args: string[]) => {
    const path = args.at(-1)!;
    const key = command === 'git' ? 'tree' : path.endsWith(`/commits/${merge}`) ? 'tested' : path.endsWith('/pulls') ? 'pulls' : path.includes('/issues/') ? 'issue' : path.endsWith('/jobs') ? 'jobs' : 'runs';
    return { status: 0, stdout: key === 'tree' ? String(responses[key]) : JSON.stringify(responses[key]) };
  });
  return execute;
}
afterEach(() => vi.clearAllMocks());
it('short-passes the green merge tree before delivery evidence exists', () => {
  const execute = fixture({ issue: body(undefined), pulls: [] });
  expect(mainPushEvidence(env, execute)).toBe('https://github.com/owner/repo/actions/runs/123/attempts/2');
  expect(execute.mock.calls.at(-1)?.[1]).toEqual(['api', `repos/owner/repo/commits/${merge}`]);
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
    { ...job, steps: [{ ...step, name: 'Verify candidate identity' }] }, { ...job, steps: [{ ...step, conclusion: 'failure' }] }]) {
    expect(mainPushEvidence(env, fixture({ jobs: { jobs: [item] } }))).toBeNull();
  }
});
it('publishes the workflow decision and reused verification link', () => {
  const directory = mkdtempSync(join(tmpdir(), 'main-push-'));
  try {
    const output = join(directory, 'output'), summary = join(directory, 'summary');
    vi.mocked(spawnSync).mockImplementation(fixture() as unknown as typeof spawnSync);
    expect(runMainPush({ ...env, GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: summary })).toBe(true);
    expect(readFileSync(output, 'utf8')).toBe('shortpass=true\n');
    expect(readFileSync(summary, 'utf8')).toContain('[merge-result run](https://github.com/owner/repo/actions/runs/123/attempts/2)');
    runMainPush({ ...env, GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_OUTPUT: output });
    expect(readFileSync(output, 'utf8')).toContain('shortpass=false\n');
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
it('keeps identity position and excludes all expensive steps on a short pass', () => {
  const workflow = readFileSync('.github/workflows/check.yml', 'utf8');
  const steps = workflow.split(/^ {6}- /m).slice(1);
  expect(steps[3]).toContain('Verify candidate identity');
  expect(steps[4]).toContain('name: Validate candidate workflows');
  expect(steps[4]).toContain('"$tool/actionlint" -shellcheck= .github/workflows/*.yml');
  const decision = steps.findIndex(item => item.includes('id: delivered'));
  expect(steps[5]).toContain('name: Free disk before checks');
  expect(decision).toBe(6);
  expect(steps[decision]).toContain('continue-on-error: true');
  for (const item of steps.slice(decision + 1, -1)) expect(item).toContain("if: steps.delivered.outputs.shortpass != 'true'");
});
