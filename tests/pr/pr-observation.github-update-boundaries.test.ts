import { z } from 'zod';
import * as ownerGithubUpdateFixture from '../fixtures/github-update-fixture.js';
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

it('migrates only the actual legacy assignment/binding, preserves snapshot provenance, and rejects ambiguous or foreign history', () => {
const input = { projectId: 'example', issue: 8, expectedVersion: 0, requestId: 'legacy-to-body', action: 'reconcile' };
ownerGithubUpdateFixture.updateState.f.issues.get(8)!.body = ownerGithubUpdateFixture.canonicalText+'\nNew requirement.\n';
ownerGithubUpdateFixture.updateState.f.comments.set(8, legacyRecords());
expect(ownerGithubUpdateFixture.update(input).status).toBe('recorded');
expect(ownerGithubUpdateFixture.updateState.f.state().assignment).toMatchObject({ id: 'legacy-owned', owner: 'legacy-worker', sessionId: ownerGithubUpdateFixture.actors.implementer.sessionId });
expect(ownerGithubUpdateFixture.updateState.f.state().legacy.references).toHaveLength(3);
expect(ownerGithubUpdateFixture.updateState.f.state().requirementsHistory[0].requirements.snapshot).toBe(ownerGithubUpdateFixture.canonicalText);
expect(ownerGithubUpdateFixture.update({ projectId: 'example', issue: 8, requestId: input.requestId, action: 'retry' })).toMatchObject({ changed: false, status: 'recorded' });
const failures = ['duplicate', 'no-binding', 'wrong-session', 'wrong-role', 'wrong-issue', 'wrong-cycle'];
for (const failure of failures) {
  ownerGithubUpdateFixture.updateState.f = ownerGithubUpdateFixture.githubFixture(); ownerGithubUpdateFixture.updateState.f.issues.get(8)!.body = ownerGithubUpdateFixture.canonicalText;
  const entries = legacyRecords();
  if (failure === 'duplicate') entries.push({ ...entries[0], id: 99 });
  if (failure === 'no-binding') entries.splice(1, 1);
  for (const entry of entries) {
    const json = /```json\n([\s\S]*?)\n```/.exec(entry.body)!;
    const value = priorPublication.parse(JSON.parse(json[1]));
    if (value.kind === 'binding-receipt' && failure === 'wrong-session') value.threadId = 'foreign';
    if (value.kind === 'binding-receipt' && failure === 'wrong-cycle') value.workCycle = 2;
    if (value.kind === 'assignment' && failure === 'wrong-role') value.role = 'reviewer';
    if (value.kind === 'assignment' && failure === 'wrong-issue') value.issue = ownerGithubUpdateFixture.taskUrl(12);
    entry.body = entry.body.replace(json[1], JSON.stringify(value));
  }
  ownerGithubUpdateFixture.updateState.f.comments.set(8, entries);
  expect(() => ownerGithubUpdateFixture.update(input)).toThrow(/Legacy/);
}
ownerGithubUpdateFixture.updateState.f = ownerGithubUpdateFixture.githubFixture(); ownerGithubUpdateFixture.updateState.f.issues.get(8)!.body = ownerGithubUpdateFixture.canonicalText;
ownerGithubUpdateFixture.updateState.f.comments.set(8, legacyRecords().slice(0, 2));
expect(ownerGithubUpdateFixture.update(input).status).toBe('recorded');
});

it('rejects reconciliation without an assigned owner', () => {
expect(() => ownerGithubUpdateFixture.update({ ...ownerGithubUpdateFixture.base('unassigned', 'reconcile'), issue: 11, expectedVersion: 0 })).toThrow('assignment ownership');
ownerGithubUpdateFixture.updateState.f.issues.get(8)!.number = 99;
expect(() => ownerGithubUpdateFixture.update(ownerGithubUpdateFixture.base('wrong-issue-response', 'reconcile'))).toThrow('another issue');
});

it('handles an empty native body observed during reconciliation without inventing requirements', () => {
let reads = 0;
const issue = ownerGithubUpdateFixture.updateState.f.issues.get(8)!;
const original = issue.body;
ownerGithubUpdateFixture.updateState.f.hook((endpoint, patch) => {
  if (!(!patch && endpoint.endsWith('/issues/8'))) {
    return;
  }

  reads++;
  if (reads === 2) Object.assign(issue, { body: null });
  if (reads === 3) issue.body = original;
});
expect(() => ownerGithubUpdateFixture.update(ownerGithubUpdateFixture.base('empty-observation', 'reconcile'))).toThrow('lacks canonical');
expect(ownerGithubUpdateFixture.updateState.f.calls.some(call => call.patch)).toBe(false);
});

it('retires results whose head, cycle or requirements change', () => {
ownerGithubUpdateFixture.updateState.f.afterWrite(endpoint => { if (endpoint.endsWith('/issues/8')) ownerGithubUpdateFixture.updateState.f.pull.head.sha = ownerGithubUpdateFixture.previousSha; });
expect(() => ownerGithubUpdateFixture.update(ownerGithubUpdateFixture.result())).toThrow('Publication pending');
expect(ownerGithubUpdateFixture.updateState.f.state().requests.at(-1)?.publication?.status).toBe('superseded');
for (const mode of ['initial-requirements', 'initial-cycle', 'late-requirements', 'late-cycle', 'confirmed-head']) {
  ownerGithubUpdateFixture.updateState.f = ownerGithubUpdateFixture.githubFixture(); let sourceWrites = 0; let targetWritten = false; let sourceReads = 0; let done = false;
  ownerGithubUpdateFixture.updateState.f.afterWrite(endpoint => {
    if (endpoint.endsWith('/issues/8')) { sourceWrites++; if (mode === 'confirmed-head' && sourceWrites === 2) ownerGithubUpdateFixture.updateState.f.pull.head.sha = ownerGithubUpdateFixture.previousSha; }
    if (!endpoint.endsWith('/pulls/17')) {
      return;
    }

    targetWritten = true; sourceReads = 0;
  });
  ownerGithubUpdateFixture.updateState.f.hook((endpoint, patch) => {
    if (patch || done) return;
    const initial = mode.startsWith('initial') && sourceWrites === 1 && !targetWritten && endpoint.endsWith('/pulls/17');
    const late = mode.startsWith('late') && targetWritten && endpoint.endsWith('/issues/8') && ++sourceReads === 1;
    if (!initial && !late) return;
    done = true;
    if (mode.endsWith('requirements')) ownerGithubUpdateFixture.updateState.f.issues.get(8)!.body += '\nChanged after record.\n';
    else { const state = ownerGithubUpdateFixture.updateState.f.state(); state.assignment!.workCycle++; ownerGithubUpdateFixture.updateState.f.setState(state); }
  });
  expect(() => ownerGithubUpdateFixture.update(ownerGithubUpdateFixture.result())).toThrow(/Publication pending/);
  expect(ownerGithubUpdateFixture.updateState.f.state().requests.at(-1)?.publication?.status).toBe('superseded');
}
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

it('releases the actual stopped legacy primary without impersonating it or inventing ownership', () => {
ownerGithubUpdateFixture.updateState.f.issues.get(8)!.body = ownerGithubUpdateFixture.canonicalText;
ownerGithubUpdateFixture.updateState.f.comments.set(8, legacyRecords());
const input = { projectId: 'example', issue: 8, expectedVersion: 0, requestId: 'retire-legacy', action: 'release',
  assignmentId: 'legacy-owned', workCycle: 1, disposition: 'stopped', reason: 'Native thread is stopped', reference: 't3-thread://v2/env/actual' };
expect(() => ownerGithubUpdateFixture.update({ ...input, assignmentId: 'foreign' }, ownerGithubUpdateFixture.actors.coordinator)).toThrow('Current primary');
expect(ownerGithubUpdateFixture.update(input, ownerGithubUpdateFixture.actors.coordinator)).toMatchObject({ status: 'recorded', changed: true });
expect(ownerGithubUpdateFixture.updateState.f.state().assignmentHistory?.[0]).toMatchObject({ assignment: { id: 'legacy-owned', owner: 'legacy-worker', sessionId: ownerGithubUpdateFixture.actors.implementer.sessionId, active: true }, disposition: 'stopped' });
expect(ownerGithubUpdateFixture.updateState.f.state().legacy.references).toHaveLength(3);
expect(ownerGithubUpdateFixture.updateState.f.state().assignment?.active).toBe(false);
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
expect(ownerGithubUpdateFixture.updateState.f.calls.some(call => call.patch)).toBe(false);
});

it('observes native PR heads before pruning decisions and refuses thirty current-head decisions', () => {
ownerGithubUpdateFixture.assign(); ownerGithubUpdateFixture.decide(ownerGithubUpdateFixture.decision());
const state = ownerGithubUpdateFixture.updateState.f.state();
state.decisions = Array.from({ length: 30 }, (_, i) => ({ ...state.decisions[0], id: `current-${i}` }));
ownerGithubUpdateFixture.updateState.f.setState(state); ownerGithubUpdateFixture.updateState.f.calls.length = 0;
expect(() => ownerGithubUpdateFixture.decide(ownerGithubUpdateFixture.decision('overflow'))).toThrow('Metadata decisions limit 30');
expect(ownerGithubUpdateFixture.updateState.f.calls.some(call => call.endpoint.endsWith('/pulls/17'))).toBe(true);
expect(ownerGithubUpdateFixture.updateState.f.calls.some(call => call.patch)).toBe(false);
});

const priorPublication = z.record(z.string(), z.unknown());
