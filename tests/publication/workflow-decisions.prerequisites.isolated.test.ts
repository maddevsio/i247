import { loadConfig } from '../../src/config/file.js';
import * as configFile from '../../src/config/file.js';
import { writeFileSync } from 'node:fs';
import { stringify } from 'yaml';
import { expect, it, vi } from 'vitest';
import * as ci from '../../src/ci/workflow-ci.js';
import * as receipts from '../../src/runtime/workflow-receipts.js';
import * as admission from '../../src/task/workflow-task-admission.js';
import * as publication from '../../src/cli/verb-publication.js';
import * as github from '../../src/pr/observation.js';
import { decisionsFor } from '../../src/config/decision-policy.js';
import { checkWorkflowDeliveryAdmission, publishWorkflowDecision, validateWorkflowDecision } from '../../src/publication/workflow-decisions.js';
import { mockDecisions, recordFixtureQueuedCandidate, recordFixtureWorkflowCandidate, selectFixtureDecisionRoles } from '../fixtures/onboarding/workflow-decisions.js';
import { declarativeStartupYaml, withStartupFixture } from '../fixtures/onboarding/startup.js';

it('records early review only under matching configured prerequisites and keeps delivery behind green CI', async () => {
  await withStartupFixture(async ({ config, path }) => {
    const issue = 878;
    const environment = 'fixture';
    const contract = selectFixtureDecisionRoles(config, { issue, environment, project: 'fixture', scopeLabel: 'Approved scope' });
    const legacy = decisionsFor(contract);
    contract.decisions = { review: { ...legacy.review, criterion: 'REVIEW' }, acceptance: { ...legacy.acceptance, criterion: 'ACCEPT' } };
    config.roles.reviewer.permissions.push('github.decision');
    config.roles.dispatcher.permissions.push('delivery.execute');
    const stage = { criteria: [], entry: ['Evidence available'], output: 'Stage outcome', terminal: false };
    const dispatcher = { roles: ['dispatcher'] };
    const outcome = { meaning: 'Native stage evidence', next: 'Observe candidate', requiredForDelivery: true };
    contract.taskDefaults!.outcomes.push({ ...outcome, id: 'IMPL', source: 'result' }, { ...outcome, id: 'CI', source: 'ci' });
    config.workflow = { initial: 'ci', stages: {
      ci: { ...stage, criteria: ['IMPL', 'CI'], owner: dispatcher, transitions: [{ to: 'review', when: 'Prerequisites pass' }] },
      review: { ...stage, owner: { decision: 'review' }, transitions: [{ to: 'deliver', when: 'Review passes' }] },
      deliver: { ...stage, owner: dispatcher, transitions: [{ to: 'done', when: 'Delivery verified' }] },
      done: { ...stage, owner: dispatcher, transitions: [], terminal: true },
    } };
    writeFileSync(path, stringify(config));
    const head = 'a'.repeat(40);
    const revision = { base: 'b'.repeat(40), tested: 'c'.repeat(40) };
    const { assignment, candidate } = await recordFixtureWorkflowCandidate(config, path, {
      runId: 'run', issue, requirements: 'scope', worker: { threadId: 'worker', environment },
      candidate: { repository: contract.repository, pr: 17, head },
    });
    vi.spyOn(admission, 'assignWorkflowTask').mockResolvedValue(assignment);
    const pending = {
      ...revision, status: 'pending' as const, reason: 'queued', wait: true, waitMs: 1, waitMaxMs: 1,
      timeoutMs: 1, attempts: 1, rework: null, retryable: false, run: null, runId: null,
    };
    const checkCi = vi.spyOn(ci, 'checkWorkflowCi').mockResolvedValue(pending);
    const notes = 'Correct this candidate. Local tests: 12 passed.';
    const receipt = vi.spyOn(receipts, 'verifyTaskAgentReceipt').mockResolvedValue({ head, ...revision, tested: notes, verdict: 'changes', notes });
    vi.spyOn(github, 'verifyBodyWriter').mockImplementation(() => {});
    const publish = vi.spyOn(publication, 'publishReviewComment').mockReturnValue('https://github.com/team/target/pull/17#issuecomment-1');
    const publishReview = () => publishWorkflowDecision(path, assignment, candidate, 'review', { threadId: 'reviewer' }, 0, undefined, undefined, { ...revision, correction: true });
    await expect(publishReview()).rejects.toThrow('require current exact-candidate CI');
    config.workflow.stages.review.requires = ['IMPL'];
    writeFileSync(path, stringify(config));
    checkCi.mockResolvedValueOnce({ ...pending, tested: head });
    await expect(publishReview()).rejects.toThrow('current exact CI revision');
    expect(validateWorkflowDecision(path, 'review', null)).toContain('Invalid response');
    expect(validateWorkflowDecision(path, 'review', { notes: 7, verdict: 'approve' })).toContain('Invalid notes');
    expect(validateWorkflowDecision(path, 'review', { notes, verdict: notes })).toContain('Invalid verdict');
    expect(validateWorkflowDecision(path, 'review', { notes, verdict: 'changes' })).toBeNull();
    await expect(publishReview()).resolves.toMatchObject({ approved: false });
    expect(receipt).toHaveBeenLastCalledWith(assignment.run, 'decision-review-correction',
      { threadId: 'reviewer', environment }, 'briefing-review');
    await expect(checkWorkflowDeliveryAdmission(path, assignment, candidate)).rejects.toThrow('require current exact-candidate CI');
    expect(publish).toHaveBeenCalledTimes(1);
    expect(publish.mock.calls[0][4]).toContain(notes);
    expect(publish.mock.calls[0][4]).toContain(revision.tested);
    vi.spyOn(configFile, 'loadConfig').mockImplementationOnce(() => { throw new Error('Configuration unavailable'); });
    expect(() => validateWorkflowDecision(path, 'review', { notes, verdict: 'changes' })).toThrow('Configuration unavailable');
  });
});

it.each([false, true])('binds delivery evidence to the declared acceptance operation (%s)', async acceptance => {
  await withStartupFixture(async ({ config: original, path }) => {
    const head = 'a'.repeat(40);
    const revision = { base: 'b'.repeat(40), tested: 'c'.repeat(40) };
    const environment = 'fixture';
    const comment = 'https://github.com/team/target/pull/17#issuecomment-';
    const yaml = declarativeStartupYaml(original);
    const contract = original.githubReadiness!;
    yaml.set('t3', { environmentId: environment, management: {
      ref: 'i247-management', params: { project: 'fixture', taskBase: 'main' },
    } });
    yaml.setIn(['githubReadiness', 'repository'], contract.repository);
    yaml.setIn(['githubReadiness', 'ciSource', 'repository'], contract.repository);
    yaml.setIn(['githubReadiness', 'bodyWriter'], contract.bodyWriter);
    yaml.setIn(['githubReadiness', 'testFixture'], true);
    if (!acceptance) {
      yaml.deleteIn(['workflow', 'stages', 'acceptance']);
      yaml.deleteIn(['githubReadiness', 'decisions', 'acceptance']);
      yaml.deleteIn(['githubReadiness', 'taskDefaults', 'outcomes', 3]);
      yaml.deleteIn(['workflow', 'stages', 'delivery', 'requires', 3]);
      yaml.setIn(['workflow', 'stages', 'implementation', 'transitions', 0, 'to'], 'review');
      yaml.setIn(['workflow', 'stages', 'review', 'transitions', 0, 'to'], 'ci');
      yaml.setIn(['workflow', 'stages', 'ci', 'transitions', 0, 'to'], 'delivery');
      yaml.setIn(['workflow', 'stages', 'delivery', 'transitions', 1, 'to'], 'review');
    }
    writeFileSync(path, String(yaml));
    const config = loadConfig(path);
    const { assignment, candidate } = await recordFixtureQueuedCandidate(config, path, {
      runId: 'run', issue: 878, requirements: 'approved docs', worker: { threadId: 'worker', environment },
      candidate: { repository: contract.repository, pr: 17, head },
    });
    const mocks = mockDecisions(head, revision, comment, '2026-03-01T00:00:00Z');
    mocks.currentScope.mockResolvedValue(assignment);
    mocks.verify.mockResolvedValue({ head, ...revision, verdict: 'approve', notes: 'Review passed.' });
    if (!acceptance) mocks.checkCi.mockResolvedValue({ ...mocks.verifiedCi, status: 'pending' });
    await publishWorkflowDecision(path, assignment, candidate, 'review', { threadId: 'reviewer', environment }, 1, 2);
    expect(mocks.verify).toHaveBeenLastCalledWith(assignment.run, 'decision-review-recheck-2-1',
      { threadId: 'reviewer', environment }, 'briefing-review-recheck-2-1', 2);
    mocks.checkCi.mockResolvedValue(mocks.verifiedCi);
    if (acceptance) {
      await expect(checkWorkflowDeliveryAdmission(path, assignment, candidate)).rejects.toThrow('positive acceptance');
      mocks.verify.mockResolvedValue({ head, ...revision, verdict: 'accept', notes: '## Checked\nScope matched.' });
      await publishWorkflowDecision(path, assignment, candidate, 'acceptance', { threadId: 'acceptor', environment });
    }
    await expect(checkWorkflowDeliveryAdmission(path, assignment, candidate)).resolves.toMatchObject({
      review: comment + 1, acceptance: acceptance ? comment + 2 : '', ci: { status: 'success', ...revision },
    });
  });
});
