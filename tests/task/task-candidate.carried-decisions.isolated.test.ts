import { execFileSync } from 'node:child_process';
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import { issueInstallation } from '../fixtures/github-update/issue-installation.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { githubFixture, bodyTime } from '../fixtures/github-fixture.js';
import { candidateSha, previousSha, nativeCiEvidence } from '../fixtures/fixture.js';
import { taskCandidate } from '../../src/task/task-candidate.js';
import { resolvedDecision } from '../../src/publication/decisions.js';
import { observePr, readinessForIssue } from '../../src/pr/pr-observation.js';
import { prStatus } from '../../src/pr/pr-status.js';
import { projectTaskStatus } from '../../src/task/task-status.js';
import { renderTask } from '../../src/task/render-task-status.js';
import { deliverCandidate } from '../../src/cli/verb-publication.js';
vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
let f: ReturnType<typeof githubFixture>;
const base = 'c'.repeat(40), oldBase = 'd'.repeat(40);
let changed = false;
beforeEach(() => {
  f = githubFixture(); changed = false;
  const settings = f.config.githubReadiness!;
  settings.taskDefaults!.outcomes.push({ id: 'REVIEW', meaning: 'Review', source: 'review', requiredForDelivery: true, next: 'Review' }, { id: 'ACCEPTANCE', meaning: 'Accept', source: 'decision', requiredForDelivery: true, next: 'Accept' }, { id: 'CI', meaning: 'CI', source: 'ci', requiredForDelivery: true, next: 'CI' });
  Object.assign(f.pull, { base: { sha: base, ref: 'main' }, draft: false });
  const state = f.state();
  for (const [purpose, role, scope] of [['review', 'reviewer', 'REVIEW'], ['acceptance', 'acceptor', 'ACCEPTANCE']]) {
    state.decisionAssignments.push({ ...state.assignment!, id: role, role, sessionId: role, scope: [scope] });
    state.decisions.push({ id: role, pr: 17, assignmentId: role, purpose, role, sessionId: role, sha: previousSha, requirementsHash: state.requirements.hash, workCycle: 1, scope: [scope], verdict: 'passed', evidence: ['https://github.com/evidence'], reason: 'Independent proof', at: bodyTime, revokedAt: null });
    state.requests.push({ id: role, digest: 'a'.repeat(64), publication: { pr: 17, sha: previousSha, workCycle: 1, status: 'published', error: null } });
  }
  state.progress = { sha: previousSha, requirementsHash: state.requirements.hash, at: bodyTime, reason: 'Done', next: 'Review', trigger: 'Decision', evidence: [], slices: [], assignmentId: state.assignment!.id, role: state.assignment!.role, sessionId: state.assignment!.sessionId, workCycle: 1, operationId: 'result', outcomes: [{ id: 'SCOPE', verdict: 'passed', summary: 'Done', evidence: ['https://github.com/proof'] }] };
  state.requests.push({ id: 'result', digest: 'a'.repeat(64), publication: { pr: 17, sha: previousSha, workCycle: 1, status: 'published', error: null } });
  f.setState(state);
  const transport = vi.mocked(execFileSync).getMockImplementation()!;
  vi.mocked(execFileSync).mockImplementation((command, args, options) => {
    if (command === 'git') {
      if (args!.includes('--remerge-diff')) return changed ? 'resolution diff' : '';
      if (args![0] === 'show') return `${previousSha} ${base}`;
      if (args![0] === 'merge-base') return args![1] === previousSha ? oldBase : base;
      return changed && args!.at(-2) !== oldBase ? 'changed patch' : 'same patch';
    }
    if (args![1]?.includes('/compare/')) return JSON.stringify({ behind_by: 0 });
    if (args![0] === 'pr') { f.pull.merged = true; return ''; }
    if (args![0] === 'issue') { f.issues.get(8)!.state = 'closed'; return ''; }
    return transport(command, args, options);
  });
});
const settings = () => ({ ...f.config.githubReadiness!, installation: f.config, root: '/target/notetaker' });
const resolution = (purpose = 'review', scope = 'REVIEW', sha = candidateSha, baseSha: string | undefined = base) => resolvedDecision(settings(), f.state(), purpose, scope, sha, baseSha);
it('carries review and acceptance into status and delivery only with new-head CI', () => {
  const config = readinessForIssue(settings(), 8);
  const status = prStatus(config, observePr(config, 17), nativeCiEvidence());
  expect(status.blockers).toEqual([]);
  expect(status.rows.find(r => r.id === 'REVIEW')!.status).toContain(`review ✅ (carried from ${previousSha.slice(0, 7)})`);
  const task = projectTaskStatus(settings(), 8);
  expect(renderTask(task, { project: 'example', config: 'i247.yaml' })).toContain(`review ✅ (carried from ${previousSha.slice(0, 7)})`);
  f.checks[0].conclusion = 'failure';
  expect(() => deliverCandidate(config, 17)).toThrow('CI');
  f.checks[0].conclusion = 'success';
  expect(deliverCandidate(config, 17)).toMatchObject({ merged: true, closed: true, head: candidateSha });
  expect(f.state().decisions.every(d => d.sha === previousSha)).toBe(true);
});
it('offers a narrow re-check after changed resolution in both status formats', () => {
  changed = true;
  const task = projectTaskStatus(settings(), 8);
  expect(task.decisions.every(d => d.decision === null)).toBe(true);
  expect(renderTask(task, { project: 'example', config: 'i247.yaml' })).toContain('git range-diff');
  const config = readinessForIssue(settings(), 8);
  expect(prStatus(config, observePr(config, 17)).rows.find(r => r.id === 'REVIEW')!.next).toContain('git range-diff');
});
it('retains exact decisions and refuses unavailable or invalid independent receipts', () => {
  expect(resolution('review', 'REVIEW', previousSha).carriedFrom).toBeNull();
  expect(resolvedDecision(settings(), null, 'review', 'REVIEW', candidateSha, base).decision).toBeNull();
  expect(resolution('missing').decision).toBeNull();
  expect(resolution('review', 'OTHER').decision).toBeNull();
  expect(resolvedDecision(settings(), f.state(), 'review', 'REVIEW', candidateSha).decision).toBeNull();
  for (const mutation of ['failed', 'revoked', 'inactive', 'cycle', 'requirements', 'pending', 'superseded']) {
    const state = f.state();
    if (mutation === 'failed') state.decisions[0].verdict = 'failed';
    if (mutation === 'revoked') state.decisions[0].revokedAt = bodyTime;
    if (mutation === 'inactive') state.decisionAssignments[0].active = false;
    if (mutation === 'cycle') state.decisions[0].workCycle = 2;
    if (mutation === 'requirements') state.decisions[0].requirementsHash = 'f'.repeat(64);
    if (mutation === 'pending' || mutation === 'superseded') state.requests[0].publication!.status = mutation;
    expect(resolvedDecision(settings(), state, 'review', 'REVIEW', candidateSha, base).decision).toBeNull();
  }
});
it('honors opt-out and all-role aggregation without borrowing unassigned or absent decisions', () => {
  const policy = { roles: ['reviewer', 'other'], criterion: 'REVIEW', marker: 'Review', verdicts: { positive: 'approve', negative: 'changes' }, required: 'all' as const, kind: 'agent' as const, guidance: 'code-review' as const, humanHandoff: false, carryOverOnBaseMerge: false };
  f.config.githubReadiness!.decisions = { review: policy };
  expect(resolution().decision).toBeNull();
  policy.carryOverOnBaseMerge = true;
  expect(resolution().decision?.verdict).toBe('passed');
  const state = f.state();
  state.decisionAssignments.push({ ...state.decisionAssignments[0], id: 'other', role: 'other', sessionId: 'other' });
  expect(resolvedDecision(settings(), state, 'review', 'REVIEW', candidateSha, base).decision).toBeNull();
  state.assignment = null;
  expect(resolvedDecision(settings(), state, 'review', 'REVIEW', candidateSha, base).decision).toBeNull();
  state.decisionAssignments = [];
  expect(resolvedDecision(settings(), state, 'review', 'REVIEW', candidateSha, base).decision).toBeNull();
});

function failGit() {
  const transport = vi.mocked(execFileSync).getMockImplementation()!;
  vi.mocked(execFileSync).mockImplementation((command, args, options) => {
    if (command === 'git') throw new Error('fatal: bad object');
    return transport(command, args, options);
  });
}
it('shows current-head review and acceptance from the factory cwd even when carry-over Git fails', async () => {
  const configFile = await import('../../src/config/config-file.js');
  const { runGithubCommand } = await import('../../src/cli/github-cli.js');
  const temporary = temporaryDirectory('candidate-target-');
  onTestFinished(temporary.remove);
  const root = temporary.path;
  expect(root).not.toBe(process.cwd());
  const state = f.state();
  f.config = { ...f.config, id: 'notetaker', root };
  const installation = issueInstallation(f.config);
  vi.spyOn(configFile, 'loadConfig').mockReturnValue(f.config);
  for (const decision of state.decisions) decision.sha = candidateSha;
  for (const request of state.requests.slice(0, 2)) request.publication!.sha = candidateSha;
  installation.seed(state, f.issues.get(8)!.body);
  failGit();
  const output: string[] = [];
  await runGithubCommand('task-status', { config: 'factory.yaml', project: 'notetaker', issue: '8' }, ['task-status'], text => output.push(text));
  expect(output.join('')).toContain('review ✅');
  expect(output.join('')).toContain('acceptance ✅');
  const config = readinessForIssue({ ...settings(), root }, 8);
  const status = prStatus(config, observePr(config, 17));
  expect(status.rows.filter(row => ['REVIEW', 'ACCEPTANCE'].includes(row.id)).every(row => row.verdict === 'passed')).toBe(true);
  expect(execFileSync).toHaveBeenCalledWith('git', expect.any(Array), expect.objectContaining({ cwd: root, stdio: ['pipe', 'pipe', 'pipe'] }));
});
it('uses the target root for all carry-over Git calls and reports unavailable evidence once per decision', () => {
  const task = projectTaskStatus(settings(), 8);
  expect(task.decisions.every(row => row.decision?.verdict === 'passed')).toBe(true);
  const calls = vi.mocked(execFileSync).mock.calls.filter(call => call[0] === 'git');
  expect(calls.length).toBeGreaterThan(1);
  for (const call of calls) expect(call[2]).toMatchObject({ cwd: settings().root, stdio: ['pipe', 'pipe', 'pipe'] });
  failGit();
  const failed = projectTaskStatus(settings(), 8);
  expect(failed.decisions.every(row => row.decision === null && row.recheck === 'Carry-over unavailable: git evidence unavailable')).toBe(true);
  expect(JSON.stringify(failed)).not.toContain('fatal:');
});
it('retains carry-over and narrow re-check guidance in the current-candidate projection', () => {
  const config = readinessForIssue(settings(), 8);
  const current = () => taskCandidate(config, projectTaskStatus(settings(), 8), f.config);
  const carried = current();
  expect(carried.summary).toContain(`review ✅ (carried from ${previousSha.slice(0, 7)})`);
  expect(carried.summary).toContain('current-head result required');
  expect(carried.ci?.candidate_sha).toBe(candidateSha);
  expect(carried.next).toContain('task-impl');
  changed = true;
  const recheck = current();
  expect(recheck.decisions.every(d => d.recheck?.includes('git range-diff'))).toBe(true);
  expect(renderTask(recheck, { project: 'example', config: 'i247.yaml' }, recheck.ci)).toContain('git range-diff');
  const state = f.state(); state.progress!.sha = candidateSha; f.setState(state);
  expect(current().next).toContain('git range-diff');
});

it('requests only merge-result CI for a current unchanged task head', () => {
  const config = readinessForIssue(settings(), 8);
  config.delivery = { ...config.delivery, freshness: 'merge-result' };
  const state = f.state();
  state.progress!.sha = candidateSha;
  f.setState(state);
  f.ciSpy.mockReturnValue({ ...nativeCiEvidence(), identity: 'merge-result', pr: '17', base_sha: base, status: 'pending' });
  const current = taskCandidate(config, projectTaskStatus(config, 8), f.config);
  expect(current.phase).toBe('⏳ pending — merge-result CI required');
  expect(current.next).toContain('retain task-impl, review and acceptance');
});
