import { createHash } from 'node:crypto';
import * as ownerGithubUpdateFixture from '../fixtures/github-update-fixture.js';
import { expect, it } from 'vitest';
import { metadataEnd, metadataStart, replaceBodyState } from '../fixtures/github-update/legacy-issue-body.js';
import * as ownerPrObservation from '../../src/pr/pr-observation.js';
import { confirmPrCheck, prCheck, prStatus, publishReadiness, readinessMarkdown } from '../../src/pr/pr-status.js';
import * as ownerTaskStatus from '../../src/task/task-status.js';

it('publishes the issue 12 result and independent review from its own configured facts', () => {
  ownerGithubUpdateFixture.updateState.f.config.githubReadiness!.taskDefaults = ownerGithubUpdateFixture.configuration().githubReadiness!.taskDefaults;
  const state = ownerGithubUpdateFixture.canonicalState(12);
  state.assignment!.scope = ['TASK-IMPL'];
  const text = ownerGithubUpdateFixture.canonicalText + '\n## Acceptance criteria\n- [ ] **AC-01** — Independent decisions\n- [ ] **AC-02** — Live measurements after landing\n';
  state.requirements.snapshot = text;
  state.requirements.hash = createHash('sha256').update(text).digest('hex');
  ownerGithubUpdateFixture.updateState.f.setState(state, text);
  const input = { ...ownerGithubUpdateFixture.result('issue12-result'), issue: 12, progress: { ...ownerGithubUpdateFixture.result().progress,
    acEvidence: [{ id: 'AC-01', status: 'in-progress', evidence: [], remaining: '[gates] Independent review and product acceptance' },
      { id: 'AC-02', status: 'in-progress', evidence: [], remaining: 'After landing: live measurements by coordinator' }],
    outcomes: [{ id: 'TASK-IMPL', verdict: 'passed', summary: 'Issue 12 evidence', evidence: [ownerGithubUpdateFixture.taskUrl(12)] }] } };
  expect(ownerGithubUpdateFixture.update(input)).toMatchObject({ ready: false, status: 'published' });
  expect(ownerGithubUpdateFixture.updateState.f.state(12).progress!.outcomes![0].summary).toBe('Issue 12 evidence');
  expect(ownerGithubUpdateFixture.updateState.f.pull.body).not.toContain('P8-OUTPUT');
  expect(ownerGithubUpdateFixture.updateState.f.state().progress).toBeNull();
  expect(ownerGithubUpdateFixture.updateState.f.state(12).progress?.sha).toBe(ownerGithubUpdateFixture.candidateSha);
  expect(ownerGithubUpdateFixture.update({ projectId: 'example', issue: 12, requestId: input.requestId, action: 'retry' }).status).toBe('published');
  const assigned = { projectId: 'example', issue: 12, expectedVersion: ownerGithubUpdateFixture.updateState.f.state(12).version, requestId: 'issue12-review-assignment', action: 'assign-decision', purpose: 'review', targetId: 'review-12', targetOwner: 'reviewer', targetRole: 'reviewer', targetSession: ownerGithubUpdateFixture.actors.reviewer.sessionId, targetReference: 't3-thread://v2/environment/independent', scope: ['TASK-REVIEW'] };
  ownerGithubUpdateFixture.update(assigned, ownerGithubUpdateFixture.actors.coordinator);
  const review = { projectId: 'example', issue: 12, expectedVersion: ownerGithubUpdateFixture.updateState.f.state(12).version, requestId: 'issue12-review', action: 'record', assignmentId: 'review-12', purpose: 'review', pr: 17, sha: ownerGithubUpdateFixture.candidateSha, workCycle: 1, scope: ['TASK-REVIEW'], verdict: 'passed', evidence: [ownerGithubUpdateFixture.taskUrl(12)], reason: 'Independent review' };
  expect(() => ownerGithubUpdateFixture.decide(review, ownerGithubUpdateFixture.actors.implementer)).toThrow();
  expect(ownerGithubUpdateFixture.decide(review, ownerGithubUpdateFixture.actors.reviewer)).toMatchObject({ ready: false });
  expect(ownerGithubUpdateFixture.updateState.f.state(12).decisions).toHaveLength(1);
  expect(ownerGithubUpdateFixture.updateState.f.pull.body).toContain('Independent review');
  expect(ownerGithubUpdateFixture.updateState.f.pull.body).toContain('## Summary');
  expect(ownerGithubUpdateFixture.updateState.f.issues.get(12)!.body).toContain('| AC-01 | 🟡');
  ownerGithubUpdateFixture.update({ ...assigned, expectedVersion: ownerGithubUpdateFixture.updateState.f.state(12).version, requestId: 'issue12-accept-assignment', purpose: 'acceptance', targetId: 'accept-12', targetRole: 'acceptor', targetSession: ownerGithubUpdateFixture.actors.acceptor.sessionId, scope: ['TASK-ACCEPTANCE'] }, ownerGithubUpdateFixture.actors.coordinator);
  expect(ownerGithubUpdateFixture.decide({ ...review, expectedVersion: ownerGithubUpdateFixture.updateState.f.state(12).version, requestId: 'issue12-accept', assignmentId: 'accept-12', purpose: 'acceptance', scope: ['TASK-ACCEPTANCE'] })).toMatchObject({ ready: true });
  expect(ownerGithubUpdateFixture.updateState.f.issues.get(12)!.body).toContain('| AC-01 | 🟢 Verified');
  expect(ownerGithubUpdateFixture.updateState.f.issues.get(12)!.body).not.toContain('| AC-01 | 🟡');
  expect(ownerGithubUpdateFixture.updateState.f.issues.get(12)!.body).toContain('| AC-02 | 🟡 In progress | Pending | After landing: live measurements by coordinator |');
  expect(ownerGithubUpdateFixture.updateState.f.pull.body).not.toContain('[evidence]');

});

it('rejects missing/stale/foreign-head status, publishes truthfully, then permits idempotent scoped retry', () => {
  ownerGithubUpdateFixture.settings().outcomes[0].source = 'ci';
  const first = prCheck(ownerGithubUpdateFixture.settings(), 17);
  expect(first).toMatchObject({ ready: false, criteriaReady: true, published: true, changed: true });
  expect(first.blockers[0].criterion).toContain('missing/stale');
  expect(prCheck(ownerGithubUpdateFixture.settings(), 17)).toMatchObject({ ready: true, published: true, changed: false });
  const complete = prStatus(ownerGithubUpdateFixture.settings(), ownerPrObservation.observePr(ownerGithubUpdateFixture.settings(), 17));
  expect(complete.readiness).toContain('scoped checks complete');
  expect(complete.next).toContain('product decision');
  expect(readinessMarkdown(complete)).toContain('- [x] Full CI green on exact head');
  expect(complete.rows[0].next).toBe('No action for this scoped criterion');
  ownerGithubUpdateFixture.updateState.f.pull.body = ownerGithubUpdateFixture.updateState.f.pull.body.replace('Full CI green', 'outdated CI');
  expect(prCheck(ownerGithubUpdateFixture.settings(), 17).ready).toBe(false);
  const writes = ownerGithubUpdateFixture.updateState.f.calls.filter(c => c.patch).length;
  const stale = prCheck(ownerGithubUpdateFixture.settings(), 17, ownerGithubUpdateFixture.previousSha);
  expect(stale).toMatchObject({ ready: false, published: false });
  expect(confirmPrCheck(ownerGithubUpdateFixture.settings(), 17, stale)).toBe(stale);
  expect(ownerGithubUpdateFixture.updateState.f.calls.filter(c => c.patch)).toHaveLength(writes);
  ownerGithubUpdateFixture.updateState.f.pull.body = '<!-- project-24-7:readiness:start -->';
  expect(prCheck(ownerGithubUpdateFixture.settings(), 17)).toMatchObject({ ready: false, published: false });
});

it('distinguishes successfully published blockers from readiness and observes later native facts', () => {
  expect(prCheck(ownerGithubUpdateFixture.settings(), 17)).toMatchObject({ ready: false, criteriaReady: false, published: true });
  ownerGithubUpdateFixture.settings().outcomes[0].source = 'ci';
  ownerGithubUpdateFixture.updateState.f.checks[0].status = 'in_progress';
  const changed = prCheck(ownerGithubUpdateFixture.settings(), 17);
  expect(changed.ready).toBe(false);
  expect(changed.blockers.some(b => b.criterion.includes('SCOPE'))).toBe(true);
  ownerGithubUpdateFixture.updateState.f.checks[0].status = 'completed';
  prCheck(ownerGithubUpdateFixture.settings(), 17);
  expect(prCheck(ownerGithubUpdateFixture.settings(), 17).ready).toBe(true);
  ownerGithubUpdateFixture.updateState.f.pull.body = 'Human removed table';
  expect(prCheck(ownerGithubUpdateFixture.settings(), 17)).toMatchObject({ ready: false, published: true, changed: true });
  expect(prCheck(ownerGithubUpdateFixture.settings(), 17)).toMatchObject({ ready: true, changed: false });
});

it('projects observed unsupported headings as a readiness blocker with or without a receipt', () => {
  const settings = ownerGithubUpdateFixture.settings();
  settings.outcomes[0].source = 'ci';
  const facts = ownerPrObservation.observePr(settings, 17);
  const clean = '## Summary\n\nCloses #8';
  facts.pull.body = clean;
  const ready = prStatus(settings, facts);
  expect(ready.readiness).toContain('scoped checks complete');
  expect(ready.blockers).toEqual([]);

  facts.pull.body += '\n\n## Operator backstop\n\nPrivate operator instructions';
  const blocked = prStatus(settings, facts);
  const criterion = 'Publication blocked by unsupported PR headings';
  expect(blocked.readiness).toContain('incomplete');
  expect(blocked.publicationRefusal).toContain('"Operator backstop"');
  expect(blocked).toMatchObject({
    wait: `${criterion} — Authorized publisher`,
    publication: '⏳ blocked — unsupported PR headings',
    blockers: [{ criterion, owner: 'Authorized publisher', next: blocked.next }],
  });
  expect(blocked.next).toBe('Correct the PR headings, then retry from the authorized publisher’s session.');
  expect(blocked.publicationRefusal).not.toContain('Private operator instructions');

  facts.metadata!.requests.push({ id: 'retained', digest: 'a'.repeat(64), publication: {
    pr: 17, sha: facts.pull.head.sha, workCycle: facts.metadata!.assignment!.workCycle, status: 'pending', error: null,
  } });
  const retained = prStatus(settings, facts);
  expect(retained.publication).toBe('⏳ blocked — unsupported PR headings; retained operation retained');
  expect(retained.blockers).toEqual([{ criterion, owner: 'Authorized publisher', next: retained.next }]);
  expect(retained.next).toBe('Correct the PR headings, then rerun the original command unchanged from the publisher’s assigned session (requestId=retained).');

  facts.pull.body = clean;
  const unknown = prStatus(settings, facts);
  expect(unknown.publicationRefusal).toBeUndefined();
  expect(unknown.publication).toContain('pending — operation retained');
  expect(unknown.blockers).toMatchObject([{ criterion: 'Publication pending', next: 'Retry operation retained with the same request' }]);
});

it('allows an explicit expected-hash prose cleanup, preserves it on retry and rejects stale or marker-bearing inputs', () => {
  const original = prStatus(ownerGithubUpdateFixture.settings(), ownerPrObservation.observePr(ownerGithubUpdateFixture.settings(), 17));
  const prose = { text: 'Current scope.\nStop: independent acceptance pending.\nEvidence: '+ownerGithubUpdateFixture.taskUrl()+'\n', expectedBodyHash: original.bodyHash };
  expect(publishReadiness(ownerGithubUpdateFixture.settings(), 17, ownerGithubUpdateFixture.candidateSha, prose).changed).toBe(true);
  expect(ownerGithubUpdateFixture.updateState.f.pull.body).toContain(prose.text.trim());
  expect(publishReadiness(ownerGithubUpdateFixture.settings(), 17, ownerGithubUpdateFixture.candidateSha, prose).changed).toBe(false);
  expect(() => publishReadiness(ownerGithubUpdateFixture.settings(), 17, ownerGithubUpdateFixture.candidateSha, { ...prose, text: 'Different desired text' })).toThrow('body hash changed');
  expect(() => publishReadiness(ownerGithubUpdateFixture.settings(), 17, ownerGithubUpdateFixture.candidateSha, { ...prose, text: '<!-- project-24-7:readiness:start -->' })).toThrow('Invalid guarded');
  expect(() => publishReadiness(ownerGithubUpdateFixture.settings(), 17, ownerGithubUpdateFixture.candidateSha, { ...prose, text: 'x'.repeat(32769) })).toThrow('Invalid guarded');
  ownerGithubUpdateFixture.updateState.f.pull.body = 'Human prose without table';
  expect(() => publishReadiness(ownerGithubUpdateFixture.settings(), 17, ownerGithubUpdateFixture.candidateSha, prose)).toThrow('body hash changed');
  expect(() => publishReadiness(ownerGithubUpdateFixture.settings(), 17, ownerGithubUpdateFixture.previousSha)).toThrow('candidate SHA is stale');
  ownerGithubUpdateFixture.updateState.f.pull.body = '<!-- project-24-7:readiness:end -->';
  const hash = prStatus(ownerGithubUpdateFixture.settings(), ownerPrObservation.observePr(ownerGithubUpdateFixture.settings(), 17)).bodyHash;
  expect(publishReadiness(ownerGithubUpdateFixture.settings(), 17, ownerGithubUpdateFixture.candidateSha, { text: 'Explicit authorized repair', expectedBodyHash: hash }).changed).toBe(true);
});

it('shows optional task criteria and native merge disposition without inventing acceptance', () => {
  ownerGithubUpdateFixture.settings().outcomes.push({ id: 'PARENT', meaning: 'Separate parent outcome', source: 'decision', next: 'Later independent owner', requiredForDelivery: false });
  ownerGithubUpdateFixture.updateState.f.pull.merged = true; ownerGithubUpdateFixture.updateState.f.pull.state = 'closed'; ownerGithubUpdateFixture.updateState.f.pull.merge_commit_sha = ownerGithubUpdateFixture.previousSha;
  const status = prStatus(ownerGithubUpdateFixture.settings(), ownerPrObservation.observePr(ownerGithubUpdateFixture.settings(), 17));
  expect(status.disposition).toContain(ownerGithubUpdateFixture.previousSha);
  expect(status.readiness).toContain('incomplete');
  expect(status.rows[0].verdict).toBe('unknown');
  expect(readinessMarkdown(status)).not.toContain('optional criterion');
  ownerGithubUpdateFixture.updateState.f.pull.merge_commit_sha = null;
  expect(prStatus(ownerGithubUpdateFixture.settings(), ownerPrObservation.observePr(ownerGithubUpdateFixture.settings(), 17)).disposition).toContain('unknown merge SHA');
  ownerGithubUpdateFixture.updateState.f.pull.merged = false;
  expect(prStatus(ownerGithubUpdateFixture.settings(), ownerPrObservation.observePr(ownerGithubUpdateFixture.settings(), 17)).disposition).toBe('Closed without merge');
  ownerGithubUpdateFixture.updateState.f.pull.state = 'open'; ownerGithubUpdateFixture.updateState.f.pull.draft = false;
  expect(prStatus(ownerGithubUpdateFixture.settings(), ownerPrObservation.observePr(ownerGithubUpdateFixture.settings(), 17)).disposition).toContain('Open');
  const state = ownerGithubUpdateFixture.canonicalState(); state.assignment = null; state.binding = null;
  ownerGithubUpdateFixture.updateState.f.issues.get(8)!.body = replaceBodyState(ownerGithubUpdateFixture.canonicalText, state);
  expect(ownerTaskStatus.projectTaskStatus(ownerGithubUpdateFixture.settings(), 8).owner).toBe('Unassigned');
  ownerGithubUpdateFixture.updateState.f.issues.get(8)!.body = ownerGithubUpdateFixture.canonicalText;
  expect(prStatus(ownerGithubUpdateFixture.settings(), ownerPrObservation.observePr(ownerGithubUpdateFixture.settings(), 17)).owner).toContain('Unknown');
  expect(() => replaceBodyState(metadataStart+'\n'+metadataEnd, state)).toThrow('Missing');
});

it('bounds guarded prose while allowing cleanup of an existing long legacy body', () => {
  const config = ownerGithubUpdateFixture.settings();
  ownerGithubUpdateFixture.updateState.f.pull.body = 'x'.repeat(1000);
  const observed = prStatus(config, ownerPrObservation.observePr(config, 17));
  const prose = { text: '## Summary\n\nShort result.\n\n## Notes\n\nA limit.', expectedBodyHash: observed.bodyHash };
  expect(publishReadiness(config, 17, undefined, prose).changed).toBe(true);
  expect(() => publishReadiness(config, 17, undefined, { ...prose, text: 'x'.repeat(601) })).toThrow('Summary limit is 600');
  expect(() => publishReadiness(config, 17, undefined, { ...prose, text: '## Summary\nShort.\n## Notes\n' + 'x'.repeat(401) })).toThrow('Notes limit is 400');
});
