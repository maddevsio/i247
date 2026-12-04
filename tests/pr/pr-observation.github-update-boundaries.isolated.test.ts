import * as ownerGithubUpdateFixture from '../fixtures/github-update-fixture.js';
import { coreStore } from '../../src/config/state/core-store.js';
import { afterIssueFactsSaved } from '../fixtures/github-update/issue-installation.js';
import { expect, it } from 'vitest';
import { observePr, readinessForIssue } from '../../src/pr/pr-observation.js';
import { prCheck, prStatus, publishReadiness, readinessMarkdown } from '../../src/pr/pr-status.js';
import { projectTaskStatus } from '../../src/task/task-status.js';

function legacyRecords() {
const fields = { schemaVersion: 1, owner: 'legacy-worker', workCycle: 1 };
const primary = { ...fields, kind: 'assignment', requestId: 'legacy-owned', issue: ownerGithubUpdateFixture.taskUrl(), role: 'implementer', requirements: ownerGithubUpdateFixture.canonicalState().requirements };
const related = { ...fields, assignmentRequestId: 'legacy-owned' };
const entries = [primary,
  { ...related, kind: 'binding-receipt', requestId: 'actual-binding', threadId: ownerGithubUpdateFixture.actors.implementer.sessionId, link: 't3-thread://v2/env/actual' },
  { ...related, kind: 'requirements-reconcile', requestId: 'old-reconciliation', requirements: primary.requirements }];
return entries.map((record, i) => ({ id: i + 1, user: { login: 'blitz-1306' }, created_at: ownerGithubUpdateFixture.bodyTime, html_url: ownerGithubUpdateFixture.taskUrl()+'#issuecomment-'+i,
  body: `<!-- project-24-7:${record.kind}:v1 -->\n\`\`\`json\n${JSON.stringify(record)}\n\`\`\`` }));
}

function expectNoIssuePatch() {
  expect(ownerGithubUpdateFixture.updateState.f.calls.filter(call => call.patch)).toEqual([]);
}

function historicalUnownedIssue() {
  const f = ownerGithubUpdateFixture.updateState.f;
  const issue = f.issues.get(8)!;
  coreStore(f.config).update((state, save) => {
    delete state!.issueFacts?.[issue.html_url];
    save(state!);
  });
  const comments = legacyRecords();
  f.comments.set(8, comments);
  return { f, issue, comments };
}

it('preserves legacy assignment and binding history without granting reconciliation authority', () => {
  const { f, issue, comments } = historicalUnownedIssue();
  issue.body += '\nNew requirement.';
  const original = issue.body;
  const input = { projectId: 'example', issue: 8, expectedVersion: 0, requestId: 'reconcile-historical', action: 'reconcile' };
  expect(() => ownerGithubUpdateFixture.update(input)).toThrow('assignment ownership');
  expect(f.comments.get(8)).toEqual(comments);
  expect(f.calls.some(call => call.endpoint.includes('/comments'))).toBe(false);
  expect(issue.body).toBe(original);
  expectNoIssuePatch();
});

it('rejects reconciliation without an assigned owner', () => {
expect(() => ownerGithubUpdateFixture.update({ ...ownerGithubUpdateFixture.base('unassigned', 'reconcile'), issue: 11, expectedVersion: 0 })).toThrow('assignment ownership');
ownerGithubUpdateFixture.updateState.f.issues.get(8)!.number = 99;
expect(() => ownerGithubUpdateFixture.update(ownerGithubUpdateFixture.base('wrong-issue-response', 'reconcile'))).toThrow('another issue');
});

it('refuses reconciliation when the native requirements disappear during reconciliation', () => {
  const f = ownerGithubUpdateFixture.updateState.f;
  const issue = f.issues.get(8)!;
  const accepted = f.state().requirements.hash;
  issue.body += '\nNew requirement.';
  let reads = 0;
  f.hook((endpoint, patch) => {
    if (!patch && endpoint.endsWith('/issues/8') && ++reads === 2) issue.body = '';
  });
  expect(() => ownerGithubUpdateFixture.update(ownerGithubUpdateFixture.base('empty-observation', 'reconcile'))).toThrow('Issue lacks canonical requirements');
  expect(f.state().requirements.hash).toBe(accepted);
  expect(f.comments.get(8)).toBeUndefined();
  expectNoIssuePatch();
});

it.each(['head', 'cycle', 'requirements'])('retires a result when %s changes after the pending receipt is saved', change => {
  const f = ownerGithubUpdateFixture.updateState.f;
  const issue = f.issues.get(8)!;
  let changed = false;
  const save = afterIssueFactsSaved(state => {
    if (changed || state.requests.at(-1)?.publication?.status !== 'pending') return;
    changed = true;
    if (change === 'head') f.pull.head.sha = ownerGithubUpdateFixture.previousSha;
    else if (change === 'requirements') issue.body += '\nChanged requirement after result.';
    else {
      const successor = f.state();
      successor.assignment!.workCycle++;
      successor.version++;
      f.setState(successor, issue.body);
    }
  });
  const input = ownerGithubUpdateFixture.result();
  expect(() => ownerGithubUpdateFixture.update(input)).toThrow(/Publication pending|Issue changed before write/);
  save.mockRestore();
  const retry = { projectId: input.projectId, issue: input.issue, requestId: input.requestId, action: 'retry' };
  expect(() => ownerGithubUpdateFixture.update(retry)).toThrow('Publication superseded');
  expect(f.state().requests.at(-1)?.publication?.status).toBe('superseded');
  expect(f.comments.get(8)).toBeUndefined();
});

it('keeps failed/blocked independent decisions visible and rejects each invalid assignment boundary', () => {
ownerGithubUpdateFixture.settings().outcomes[0].source = 'decision'; ownerGithubUpdateFixture.assign();
for (const verdict of ['failed', 'blocked']) {
  expect(ownerGithubUpdateFixture.decide({ ...ownerGithubUpdateFixture.decision('verdict-'+verdict), verdict }).ready).toBe(false);
  const failed = prStatus(ownerGithubUpdateFixture.settings(), observePr(ownerGithubUpdateFixture.settings(), 17));
  expect(failed.rows[0].verdict).toBe(verdict);
  expect(failed.wait).toContain(failed.rows[0].status);
  expect(failed.next).toBe(failed.rows[0].next);
  const screen = projectTaskStatus(ownerGithubUpdateFixture.settings(), 8);
  const state = ownerGithubUpdateFixture.updateState.f.state(); state.progress = { sha: ownerGithubUpdateFixture.candidateSha, at: ownerGithubUpdateFixture.bodyTime, reason: 'Handoff', next: 'Observe', trigger: 'Event', evidence: [], slices: [] }; ownerGithubUpdateFixture.updateState.f.setState(state);
  expect(screen.requirementsCurrent).toBe(true);
  const verdicts = projectTaskStatus(ownerGithubUpdateFixture.settings(), 8).decisions.map(({ decision }) => decision?.verdict);
  expect(verdicts).toContain(verdict);
}
const mutators = [
  (s: ReturnType<typeof ownerGithubUpdateFixture.canonicalState>) => { s.decisionAssignments[0].active = false; },
  (s: ReturnType<typeof ownerGithubUpdateFixture.canonicalState>) => { s.decisionAssignments[0].role = 'reviewer'; },
  (s: ReturnType<typeof ownerGithubUpdateFixture.canonicalState>) => { s.decisionAssignments[0].sessionId = 'foreign'; },
  (s: ReturnType<typeof ownerGithubUpdateFixture.canonicalState>) => { s.decisionAssignments[0].workCycle = 2; },
  (s: ReturnType<typeof ownerGithubUpdateFixture.canonicalState>) => { s.assignment = null; },
  (s: ReturnType<typeof ownerGithubUpdateFixture.canonicalState>) => { s.assignment!.active = false; },
  (s: ReturnType<typeof ownerGithubUpdateFixture.canonicalState>) => { s.assignment!.sessionId = ownerGithubUpdateFixture.actors.acceptor.sessionId; },
];
const baseline = ownerGithubUpdateFixture.updateState.f.state();
for (const change of mutators) { const state = structuredClone(baseline); change(state); ownerGithubUpdateFixture.updateState.f.setState(state); expect(() => ownerGithubUpdateFixture.decide(ownerGithubUpdateFixture.decision('invalid'))).toThrow('assignment/cycle/scope'); }
ownerGithubUpdateFixture.updateState.f.setState(baseline);
ownerGithubUpdateFixture.updateState.f.config.githubReadiness!.decisionRoles = undefined;
expect(() => ownerGithubUpdateFixture.decide(ownerGithubUpdateFixture.decision('no-role-contract'))).toThrow('assignment/cycle/scope');
});

it('keeps unknown/failure worker outcomes truthful and observes native review blockers over a recorded review', () => {
for (const verdict of ['pending', 'failed', 'blocked', 'unknown']) {
  const input = ownerGithubUpdateFixture.result('worker-'+verdict); input.progress.outcomes[0].verdict = verdict;
  expect(ownerGithubUpdateFixture.update(input).ready).toBe(false);
  expect(prStatus(ownerGithubUpdateFixture.settings(), observePr(ownerGithubUpdateFixture.settings(), 17)).rows[0].verdict).toBe(verdict);
}
ownerGithubUpdateFixture.updateState.f = ownerGithubUpdateFixture.githubFixture(); ownerGithubUpdateFixture.settings().outcomes[0].source = 'review'; ownerGithubUpdateFixture.assign('native-review', 'review');
expect(ownerGithubUpdateFixture.decide({ ...ownerGithubUpdateFixture.decision('review'), purpose: 'review', assignmentId: 'native-review' }, ownerGithubUpdateFixture.actors.reviewer).ready).toBe(true);
ownerGithubUpdateFixture.updateState.f.reviews.push({ id: 1, commit_id: ownerGithubUpdateFixture.candidateSha, state: 'CHANGES_REQUESTED', user: { login: 'native-independent' }, html_url: ownerGithubUpdateFixture.updateState.f.pull.html_url+'#review' });
expect(prStatus(ownerGithubUpdateFixture.settings(), observePr(ownerGithubUpdateFixture.settings(), 17)).rows[0].verdict).toBe('blocked');
});

it('handles missing source metadata, null native bodies and unknown declared scope without fabricated evidence', () => {
ownerGithubUpdateFixture.updateState.f.issues.get(8)!.body = ownerGithubUpdateFixture.canonicalText;
expect(readinessMarkdown(prStatus(ownerGithubUpdateFixture.settings(), observePr(ownerGithubUpdateFixture.settings(), 17)))).not.toContain('Product acceptance passed');
ownerGithubUpdateFixture.updateState.f = ownerGithubUpdateFixture.githubFixture(); Object.assign(ownerGithubUpdateFixture.updateState.f.pull, { body: null });
expect(prCheck(ownerGithubUpdateFixture.settings(), 17)).toMatchObject({ ready: false, published: true });
ownerGithubUpdateFixture.updateState.f = ownerGithubUpdateFixture.githubFixture(); let reads = 0;
ownerGithubUpdateFixture.updateState.f.hook((endpoint, patch) => { if (!patch && endpoint.endsWith('/pulls/17') && ++reads === 5) Object.assign(ownerGithubUpdateFixture.updateState.f.pull, { body: null }); });
expect(prCheck(ownerGithubUpdateFixture.settings(), 17).ready).toBe(false);
ownerGithubUpdateFixture.updateState.f = ownerGithubUpdateFixture.githubFixture();
expect(() => publishReadiness(ownerGithubUpdateFixture.settings(), 17, ownerGithubUpdateFixture.candidateSha, { text: '<!-- project-24-7:readiness:end -->', expectedBodyHash: '0'.repeat(64) })).toThrow('Invalid guarded');
});

it('refuses to release a legacy comment assignment without installed ownership', () => {
  const { f, issue, comments } = historicalUnownedIssue();
  const description = issue.body;
  const input = { projectId: 'example', issue: 8, expectedVersion: 0, requestId: 'release-historical', action: 'release',
    assignmentId: 'legacy-owned', workCycle: 1, disposition: 'stopped', reason: 'Native thread is stopped', reference: 't3-thread://v2/env/actual' };
  expect(() => ownerGithubUpdateFixture.update(input, ownerGithubUpdateFixture.actors.coordinator)).toThrow('assignment ownership');
  expect(f.comments.get(8)).toEqual(comments);
  expect(issue.body).toBe(description);
  expectNoIssuePatch();
});

it('fails closed without an issue-specific contract or configured shared defaults', () => {
const config = ownerGithubUpdateFixture.settings();
config.taskDefaults = undefined;
expect(() => readinessForIssue(config, 29)).toThrow('shared taskDefaults');
expect(() => readinessForIssue(config, 8)).toThrow('shared taskDefaults');
});

it('refuses protected history overflow before any issue or PR write', () => {
const state = ownerGithubUpdateFixture.updateState.f.state();
state.assignmentHistory = Array.from({ length: 30 }, () => ({ assignment: { ...state.assignment! }, binding: null, progress: null,
  disposition: 'stopped', reason: 'Retained reference', reference: ownerGithubUpdateFixture.taskUrl(), at: ownerGithubUpdateFixture.bodyTime }));
ownerGithubUpdateFixture.updateState.f.setState(state);
expect(() => ownerGithubUpdateFixture.update({ ...ownerGithubUpdateFixture.base('release-saturated', 'release'), assignmentId: state.assignment!.id, workCycle: 1,
  disposition: 'stopped', reason: 'Release owner', reference: ownerGithubUpdateFixture.taskUrl() }, ownerGithubUpdateFixture.actors.coordinator)).toThrow('Metadata assignmentHistory limit 30');
expectNoIssuePatch();
});

it('observes native PR heads before pruning decisions and refuses thirty current-head decisions', () => {
ownerGithubUpdateFixture.assign(); ownerGithubUpdateFixture.decide(ownerGithubUpdateFixture.decision());
const state = ownerGithubUpdateFixture.updateState.f.state();
state.decisions = Array.from({ length: 30 }, (_, i) => ({ ...state.decisions[0], id: `current-${i}` }));
ownerGithubUpdateFixture.updateState.f.setState(state); ownerGithubUpdateFixture.updateState.f.calls.length = 0;
expect(() => ownerGithubUpdateFixture.decide(ownerGithubUpdateFixture.decision('overflow'))).toThrow('Metadata decisions limit 30');
expect(ownerGithubUpdateFixture.updateState.f.calls.some(call => call.endpoint.endsWith('/pulls/17'))).toBe(true);
expectNoIssuePatch();
});
