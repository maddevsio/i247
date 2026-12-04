import { writeFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { readinessForIssue } from '../../src/pr/pr-observation.js';
import { parseIssueEvent } from '../../src/publication/github-issue-event.js';
import { publishCommandOutcome, publishDeliveryOutcome } from '../../src/publication/github-issue-outcome.js';
import { bodyTime, canonicalState, canonicalText, githubFixture } from '../fixtures/github-fixture.js';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));

const candidate = '007a5580365b41a83938532cb06c878f54b1d805';
const accepted = '573005326cf408c95f79978699919d848b90b1b8f575a0c84b8700d56e2940de';
const old = '8772846452877de74795a73fcc2fb179dc12959eb40f4240bd1cc01b9095509f';
const editId = 'UCE_lAHOVppOm88AAAABlUIunc8AAAABRMyoGg';

function transport() {
  const fixture = githubFixture();
  const settings = (number: number) => readinessForIssue(fixture.config.githubReadiness!, number);
  const capture = (number: number, render: () => void) => {
    const previous = fixture.comments.get(number)?.length ?? 0;
    render();
    const comments = (fixture.comments.get(number) ?? []) as { body: string }[];
    expect(comments).toHaveLength(previous + 1);
    const body = comments.at(-1)!.body;
    const event = parseIssueEvent(body);
    expect(event?.v).toBe(1);
    expect(body.split('\n\n')[0]).toMatch(/[a-z]{4}/i);
    return { number, event, body };
  };
  return { capture, settings, fixture };
}

function ownershipSamples({ capture, settings, fixture }: ReturnType<typeof transport>) {
  const assignment = canonicalState(1016);
  assignment.assignment!.owner = 'imp-1016';
  assignment.requirements = { algorithm: 'sha256', hash: accepted, editId };
  fixture.issues.set(1016, { ...fixture.issues.get(8)!, number: 1016, html_url: assignment.issue, body: canonicalText });
  fixture.issueEdits({ lastEditedAt: '2026-12-04T18:52:32Z',
    userContentEdits: { nodes: [{ id: editId, editedAt: '2026-12-04T18:52:32Z', deletedAt: null }] } });
  const assigned = capture(1016, () => publishCommandOutcome(settings(1016), assignment, 'assign', { action: 'assign', targetId: assignment.assignment!.id }));
  assignment.assignment!.active = false;
  const released = capture(1016, () => publishCommandOutcome(settings(1016), assignment, 'release', { action: 'release', assignmentId: assignment.assignment!.id }));
  const reconciliation = canonicalState(1017);
  reconciliation.requirements = { algorithm: 'sha256', hash: '387e0427c4629b043ba478102ea0bd457e447bf2d0b2830c580cf5489c9f4dac' };
  reconciliation.requirementsHistory.push({ requirements: { algorithm: 'sha256', hash: old }, reference: reconciliation.issue, at: bodyTime });
  const reconciled = capture(1017, () => publishCommandOutcome(settings(1017), reconciliation, 'reconcile', { action: 'reconcile' }));
  expect(reconciled.body).not.toContain('**Edited**');
  expect(reconciled.body).toContain('The previous and accepted revisions could not be located in GitHub edit history.');
  expect(released.event).toMatchObject({ data: { assignmentEventId: assigned.event?.id } });
  return [assigned, released, reconciled];
}

function candidateSamples({ capture, settings }: ReturnType<typeof transport>) {
  const state = canonicalState(1004);
  state.assignment!.owner = 'imp-1004';
  const evidence = 'https://github.com/maddevsio/i247/pull/1015#issuecomment-7421159079';
  state.decisionAssignments.push({ ...state.assignment!, id: 'review', owner: 'rev-1004' });
  state.progress = { sha: candidate, operationId: 'submission', at: bodyTime, slices: [], evidence: [evidence], reason: 'Candidate', next: 'Review', trigger: 'Submission' };
  state.requests.push({ id: 'submission', digest: accepted, publication: { pr: 1015, sha: candidate, workCycle: 1, error: null, status: 'published' } });
  const ready = capture(1004, () => publishCommandOutcome(settings(1004), state, 'submission', { action: 'progress' }));
  const results = (['failed', 'passed'] as const).map(verdict => {
    const reference = verdict === 'passed' ? 'https://github.com/maddevsio/i247/pull/1013#issuecomment-7415698008' : evidence;
    const pr = verdict === 'passed' ? 1013 : 1015;
    const issue = verdict === 'passed' ? 1001 : 1004;
    const sha = verdict === 'passed' ? '191a45ef2067bed3b0ca5ddbb7b1623f4791404b' : candidate;
    const observed = { ...state, issue: canonicalState(issue).issue };
    if (verdict === 'passed') observed.decisionAssignments = [{ ...observed.decisionAssignments[0], owner: 'rev-1001-c2' }];
    observed.decisions = [{ ...state.assignment!, id: verdict, assignmentId: 'review', purpose: 'review', pr,
      sha, requirementsHash: accepted, verdict, evidence: [reference], revokedAt: null, reason: 'See the decision' }];
    const notes = verdict === 'failed' ? 'The first-task example fails validation.' : undefined;
    return capture(issue, () => publishCommandOutcome(settings(issue), observed, verdict, { action: 'record' }, notes));
  });
  return [ready, ...results];
}

it('captures the first visible POST and raw marker for all eight outcomes in isolated Issue observations', () => {
  const fake = transport();
  const delivery = captureDelivery(fake);
  const samples = [...ownershipSamples(fake), ...candidateSamples(fake), captureBlocker(fake, 'The fixture lacks a passing validation run.'), delivery];
  expect(samples.map(sample => sample.event?.event)).toEqual([
    'assigned', 'released', 'reconciled', 'ready_for_review', 'changes_requested', 'approved', 'blocked', 'delivered',
  ]);
  expect(samples[4].body).toContain('[The first-task example fails validation.](https://github.com/maddevsio/i247/pull/1015#issuecomment-7421159079) imp-1004 owns the follow-up.');
  expect(samples[6].body).toContain('[The fixture lacks a passing validation run.](https://github.com/example/fixture/pull/17#issuecomment-100) imp-fixture-8 owns the follow-up.');
  const evidencePath = process.env.I247_EVENT_SAMPLES;
  if (evidencePath) writeFileSync(evidencePath, JSON.stringify(samples, null, 2) + '\n');
});

it('uses a descriptive decision link when there is no short standalone note', () => {
  const sample = captureBlocker(transport(), 'Validation did not complete.\nRerun the check after repairing the fixture.');
  expect(sample.body).toContain('[Read what is blocking the PR](https://github.com/example/fixture/pull/17#issuecomment-100).');
  expect(sample.body).not.toContain('Rerun the check');
});

it('keeps an unmatched assignment, unproven revision, and absent decision off the timeline', () => {
  const { settings, fixture } = transport();
  const state = canonicalState();
  const contract = settings(8);
  const before = fixture.calls.length;
  publishCommandOutcome(contract, state, 'other-assignment', { action: 'assign', targetId: 'other-assignment' });
  publishCommandOutcome(contract, state, 'accepted', { action: 'reconcile' });
  state.requirementsHistory.push({ requirements: state.requirements, reference: state.issue, at: bodyTime });
  publishCommandOutcome(contract, state, 'same-digest', { action: 'reconcile' });
  publishCommandOutcome(contract, state, 'missing-decision', { action: 'record' });
  expect(fixture.comments.has(8)).toBe(false);
  expect(fixture.calls).toHaveLength(before);
});

function captureDelivery({ capture, settings }: ReturnType<typeof transport>) {
  const state = canonicalState(1001);
  return capture(1001, () => publishDeliveryOutcome(settings(1001), state, 1013,
    '191a45ef2067bed3b0ca5ddbb7b1623f4791404b', '25fcb078bbc66938f76a80dca4df723a1166cd0b'));
}

function captureBlocker({ capture, settings }: ReturnType<typeof transport>, notes: string) {
  const state = canonicalState(8);
  state.issue = 'https://github.com/example/fixture/issues/8';
  state.assignment!.owner = 'imp-fixture-8';
  state.decisionAssignments.push({ ...state.assignment!, id: 'blocked-review', owner: 'rev-fixture' });
  state.decisions.push({ ...state.assignment!, id: 'blocker', purpose: 'review', assignmentId: 'blocked-review',
    pr: 17, sha: candidate, requirementsHash: accepted, verdict: 'blocked', revokedAt: null,
    evidence: ['https://github.com/example/fixture/pull/17#issuecomment-100'], reason: 'Fixture blocker' });
  return capture(8, () => publishCommandOutcome({ ...settings(8), repository: 'example/fixture' }, state, 'blocker', { action: 'record' }, notes));
}
