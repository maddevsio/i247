import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import * as ownerGithubUpdateFixture from '../fixtures/github-update-fixture.js';
import { expect, it, vi } from 'vitest';
import { afterIssueFactsSaved } from '../fixtures/github-update/issue-installation.js';
import * as ownerPrObservation from '../../src/pr/pr-observation.js';
import * as ownerPrStatus from '../../src/pr/pr-status.js';
import { projectTaskStatus } from '../../src/task/task-status.js';
import { parseIssueEvent } from '../../src/publication/github-issue-event.js';


it('records own scoped decision, shares it with task/PR views, revokes without duplication and rejects actor/owner/scope errors', () => {
  ownerGithubUpdateFixture.settings().outcomes[0].source = 'decision';
  ownerGithubUpdateFixture.assign();
  expect(() => ownerGithubUpdateFixture.assign('accept-assignment', 'acceptance', 'duplicate-assignment')).toThrow('already assigned');
  expect(ownerGithubUpdateFixture.decide(ownerGithubUpdateFixture.decision())).toMatchObject({ ready: true });
  expect(ownerGithubUpdateFixture.decide({ projectId: 'example', issue: 8, requestId: 'decision', action: 'retry' })).toMatchObject({ changed: false });
  const status = ownerPrStatus.prStatus(ownerGithubUpdateFixture.settings(), ownerPrObservation.observePr(ownerGithubUpdateFixture.settings(), 17));
  expect(status.rows[0]).toMatchObject({ verdict: 'passed', owner: asymmetric.stringContaining('acceptor') });
  const state = ownerGithubUpdateFixture.updateState.f.state(); state.progress = { sha: ownerGithubUpdateFixture.candidateSha, reason: 'Worker handoff', next: 'Observe', trigger: 'Event', evidence: [], slices: [], at: ownerGithubUpdateFixture.bodyTime }; ownerGithubUpdateFixture.updateState.f.setState(state);
  expect(projectTaskStatus(ownerGithubUpdateFixture.settings(), 8).decisions[0].decision?.verdict).toBe('passed');
  expect(projectTaskStatus(ownerGithubUpdateFixture.settings(), 8).decisions).toEqual(expect.arrayContaining([expect.objectContaining({ decision: asymmetric.objectContaining({ verdict: 'passed' }) })]));
  expect(ownerGithubUpdateFixture.decide({ ...ownerGithubUpdateFixture.base('revoke-own', 'revoke'), decisionId: 'decision' }).ready).toBe(false);
  expect(ownerGithubUpdateFixture.updateState.f.state().decisions).toHaveLength(1);
  expect(ownerGithubUpdateFixture.updateState.f.state().decisions[0].revokedAt).not.toBeNull();
  expect(() => ownerGithubUpdateFixture.decide({ ...ownerGithubUpdateFixture.base('revoke-foreign', 'revoke'), decisionId: 'absent' })).toThrow('Own decision');
  expect(() => ownerGithubUpdateFixture.decide(ownerGithubUpdateFixture.decision('bad-owner'), { role: 'acceptor', sessionId: 'foreign' })).toThrow('assignment/cycle/scope');
  expect(() => ownerGithubUpdateFixture.decide({ ...ownerGithubUpdateFixture.decision('wrong-scope'), scope: ['OTHER'] })).toThrow('assignment/cycle/scope');
  expect(() => ownerGithubUpdateFixture.decide({ ...ownerGithubUpdateFixture.decision('wrong-cycle'), workCycle: 2 })).toThrow('assignment/cycle/scope');
  expect(() => ownerGithubUpdateFixture.decide({ ...ownerGithubUpdateFixture.decision('wrong-head'), sha: ownerGithubUpdateFixture.previousSha })).toThrow('actual PR head');
  expect(() => ownerGithubUpdateFixture.decide({ ...ownerGithubUpdateFixture.decision('wrong-cap'), purpose: 'review' })).toThrow('Forbidden');
  expect(() => ownerGithubUpdateFixture.decide({ ...ownerGithubUpdateFixture.decision('role-spoof'), sessionId: 'forged' })).toThrow();
});


it.each(['record', 'link-comment', 'revoke'] as const)('retains the %s retry target and refuses a missing decision before publication', action => {
  const fixture = ownerGithubUpdateFixture;
  const { f } = fixture.updateState;
  fixture.settings().outcomes[0].source = 'decision';
  fixture.assign();
  const requestId = 'retry-' + action;
  const decisionId = action === 'record' ? requestId : 'initial-decision';
  const reference = f.pull.html_url + '#issuecomment-47';
  if (action !== 'record') fixture.decide(fixture.decision(decisionId));
  const input = action === 'record' ? fixture.decision(requestId)
    : { ...fixture.base(requestId, action), decisionId, ...(action === 'link-comment' ? { reference } : {}) };
  const interrupted = afterIssueFactsSaved(state => {
    if (state.requests.some(receipt => receipt.id === requestId)) throw new Error('Synthetic outcome unavailable');
  });
  expect(() => fixture.decide(input)).toThrow('Canonical write failed or uncertain');
  interrupted.mockRestore();

  const pending = f.state();
  const receipt = pending.requests.find(item => item.id === requestId)!;
  expect(receipt.mutation).toEqual(action === 'record' ? { action } : { action, targetId: decisionId });
  expect(pending.decisions.map(decision => decision.id)).toEqual([decisionId]);
  const retry = () => fixture.decide({ projectId: 'example', issue: 8, requestId, action: 'retry' });
  const missing = structuredClone(pending);
  missing.decisions = [];
  f.setState(missing);
  const before = f.state();
  const write = vi.fn();
  f.afterWrite(write);
  const save = afterIssueFactsSaved(vi.fn());
  expect(retry).toThrow('No authorized decision retained for this retry');
  expect(save).not.toHaveBeenCalled();
  expect(f.state()).toEqual(before);
  expect(write).not.toHaveBeenCalled();
  save.mockRestore();

  f.setState(pending);
  expect(retry()).toMatchObject({ changed: true, status: 'published' });
  expect(retry()).toMatchObject({ changed: false, status: 'published' });
  const [saved] = f.state().decisions;
  expect(saved.id).toBe(decisionId);
  expect(saved.evidence.includes(reference)).toBe(action === 'link-comment');
  expect(saved.revokedAt !== null).toBe(action === 'revoke');
});

it('links an accepted native review to the exact candidate', () => {
  const fixture = ownerGithubUpdateFixture;
  const { f } = fixture.updateState;
  fixture.settings().outcomes[0].source = 'decision';
  fixture.assign();
  const url = f.pull.html_url + '#pullrequestreview-19';
  f.reviews.push({ id: 19, commit_id: fixture.candidateSha, state: 'APPROVED', user: { login: 'acceptor' }, html_url: url });
  fixture.decide({ ...fixture.decision(), evidence: [url] });
  const comments = f.comments.get(8) as { body: string }[];
  expect(comments).toHaveLength(1);
  expect(comments[0].body).toContain(`[Decision](${url})`);
  expect(parseIssueEvent(comments[0].body)).toMatchObject({ event: 'approved', data: { pr: 17, head: fixture.candidateSha, decision: { reviewId: 19 } } });
});

it('marks an old decision unknown when upgrading its receipt after requirements change', () => {
  ownerGithubUpdateFixture.settings().outcomes[0].source = 'decision';
  ownerGithubUpdateFixture.assign();
  const input = ownerGithubUpdateFixture.decision(); ownerGithubUpdateFixture.decide(input);
  const state = ownerGithubUpdateFixture.updateState.f.state();
  const receipt = state.requests.find(r => r.id === input.requestId)!;
  receipt.operation = undefined; receipt.tool = undefined;
  ownerGithubUpdateFixture.updateState.f.setState(state);
  ownerGithubUpdateFixture.updateState.f.issues.get(8)!.body += '\nNew requirement.\n';
  expect(() => ownerGithubUpdateFixture.decide(input)).toThrow('Publication pending');
  const settings = ownerGithubUpdateFixture.settings();
  expect(projectTaskStatus(settings, 8).requirements).toBe('Changed — reconciliation required');
  expect(ownerPrStatus.prStatus(settings, ownerPrObservation.observePr(settings, 17)).rows[0].verdict).toBe('unknown');
  expect(ownerGithubUpdateFixture.updateState.f.issues.get(8)!.body).toBe(ownerGithubUpdateFixture.canonicalText + '\nNew requirement.\n');
});


it('invalidates same-SHA acceptance on rework, retains old decisions, and allows fresh independent cycle evidence', () => {
  ownerGithubUpdateFixture.settings().outcomes[0].source = 'decision'; ownerGithubUpdateFixture.assign(); ownerGithubUpdateFixture.decide(ownerGithubUpdateFixture.decision());
  expect(() => ownerGithubUpdateFixture.update({ ...ownerGithubUpdateFixture.base('bad-rework', 'rework'), pr: 17, workCycle: 2 }, ownerGithubUpdateFixture.actors.coordinator)).toThrow('Stale work cycle');
  expect(ownerGithubUpdateFixture.update({ ...ownerGithubUpdateFixture.base('rework', 'rework'), pr: 17, workCycle: 1 }, ownerGithubUpdateFixture.actors.coordinator)).toMatchObject({ ready: false });
  expect(ownerGithubUpdateFixture.updateState.f.state().assignment?.workCycle).toBe(2); expect(ownerGithubUpdateFixture.updateState.f.state().decisions).toHaveLength(1);
  expect(ownerPrStatus.prStatus(ownerGithubUpdateFixture.settings(), ownerPrObservation.observePr(ownerGithubUpdateFixture.settings(), 17)).rows[0].verdict).toBe('unknown');
  ownerGithubUpdateFixture.assign('cycle2');
  expect(ownerGithubUpdateFixture.decide({ ...ownerGithubUpdateFixture.decision('cycle2-decision'), assignmentId: 'cycle2', workCycle: 2 }).ready).toBe(true);
  expect(ownerGithubUpdateFixture.updateState.f.state().decisions).toHaveLength(2);
});
