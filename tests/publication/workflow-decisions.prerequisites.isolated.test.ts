import { writeFileSync } from 'node:fs';
import { stringify } from 'yaml';
import { expect, it, vi } from 'vitest';
import * as ci from '../../src/ci/workflow-ci.js';
import * as receipts from '../../src/runtime/workflow-receipts.js';
import * as admission from '../../src/task/workflow-task-admission.js';
import * as publication from '../../src/cli/verb-publication.js';
import * as github from '../../src/pr/pr-observation.js';
import { decisionsFor } from '../../src/config/decision-policy.js';
import { checkWorkflowDeliveryAdmission, publishWorkflowDecision } from '../../src/publication/workflow-decisions.js';
import { recordFixtureWorkflowCandidate, selectFixtureDecisionRoles } from '../fixtures/onboarding/workflow-decisions.js';
import { withStartupFixture } from '../fixtures/onboarding/startup.js';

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
    vi.spyOn(receipts, 'verifyTaskAgentReceipt').mockResolvedValue({ head, ...revision, verdict: 'changes', notes: 'Correct this candidate.' });
    vi.spyOn(github, 'verifyBodyWriter').mockImplementation(() => {});
    const publish = vi.spyOn(publication, 'publishReviewComment').mockReturnValue('https://github.com/team/target/pull/17#issuecomment-1');
    const publishReview = () => publishWorkflowDecision(path, assignment, candidate, 'review', { threadId: 'reviewer' });
    await expect(publishReview()).rejects.toThrow('require current exact-candidate CI');
    config.workflow.stages.review.requires = ['IMPL'];
    writeFileSync(path, stringify(config));
    checkCi.mockResolvedValueOnce({ ...pending, tested: head });
    await expect(publishReview()).rejects.toThrow('current exact CI revision');
    await expect(publishReview()).resolves.toMatchObject({ approved: false });
    await expect(checkWorkflowDeliveryAdmission(path, assignment, candidate)).rejects.toThrow('require current exact-candidate CI');
    expect(publish).toHaveBeenCalledTimes(1);
  });
});
