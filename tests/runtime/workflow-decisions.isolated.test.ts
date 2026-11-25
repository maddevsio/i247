import { writeFileSync } from 'node:fs';
import type { FactoryConfig } from '../../src/config/config.js';
import { stringify } from 'yaml';
import { expect, it, vi } from 'vitest';
import * as ci from '../../src/runtime/workflow-ci.js';
import * as receipts from '../../src/runtime/workflow-receipts.js';
import * as admission from '../../src/runtime/workflow-task-admission.js';
import * as publication from '../../src/cli/verb-publication.js';
import * as github from '../../src/pr/pr-observation.js';
import * as management from '../../src/runtime/management-state.js';
import { checkWorkflowDeliveryAdmission, decisionRoute, publishWorkflowDecision } from '../../src/runtime/workflow-decisions.js';
import { bindWorkflowImplementer, managementKey, recordManagementRun, recordWorkflowAssignment, recordWorkflowCandidate } from '../../src/runtime/management-state.js';
import { withStartupFixture } from '../fixtures/onboarding/startup.js';

const head = 'a'.repeat(40);
const environment = 'fixture';
const comment = 'https://github.com/team/target/pull/17#issuecomment-';

function configureDecisions(config: FactoryConfig, path: string) {
  const contract = config.githubReadiness!;
  contract.testFixture = true;
  contract.taskDefaults = { scopeLabel: 'Approved scope', outcomes: [
    { id: 'REVIEW', source: 'review', meaning: 'Review passed', next: 'Review exact candidate', requiredForDelivery: true },
    { id: 'ACCEPT', source: 'decision', meaning: 'Acceptance passed', next: 'Check approved criteria', requiredForDelivery: true },
  ] };
  contract.decisionRoles = { review: ['reviewer'], acceptance: ['acceptor'] };
  config.t3 = { environmentId: environment };
  config.roles.reviewer = { ...config.roles.dispatcher, permissions: ['review.record'] };
  config.roles.acceptor = { ...config.roles.dispatcher, permissions: ['acceptance.record'] };
  const placement = { placement: 'standalone' };
  writeFileSync(path, stringify({
    ...config, topology: { ...config.topology, actors: { ...config.topology.actors, reviewer: placement, acceptor: placement } },
  }));
  return contract;
}

it('publishes current-head decisions from independent T3 threads and requires a positive review before acceptance', async () => {
  await withStartupFixture(async ({ config, path }) => {
    expect(() => decisionRoute(path, 'review')).toThrow('requires one configured agent for review');
    const contract = configureDecisions(config, path);
    const key = managementKey(path);
    await recordManagementRun(config, key, () => ({ runId: 'run', workflow: 'i247-management', status: 'running' }));
    const assignment = await recordWorkflowAssignment(config, key, 878, () => 'scope');
    const worker = { threadId: 'worker', environment };
    await bindWorkflowImplementer(config, key, assignment, worker);
    const candidate = await recordWorkflowCandidate(config, key, assignment, worker, { repository: contract.repository, pr: 17, head });
    const currentScope = vi.spyOn(admission, 'assignWorkflowTask').mockResolvedValue(assignment);
    const verifiedCi = { status: 'success' as const, reason: 'verified', tested: head, base: null, run: 'run', wait: false, waitMs: 1000, attempts: 1 };
    const checkCi = vi.spyOn(ci, 'checkWorkflowCi').mockResolvedValue(verifiedCi);
    vi.spyOn(github, 'verifyBodyWriter').mockImplementation(() => {});
    const verify = vi.spyOn(receipts, 'verifyTaskAgentReceipt').mockResolvedValue({ head, verdict: 'accept', notes: '## Checked\nAll criteria passed.' });
    const notes = new Map<string, { html_url: string; body: string; user: { login: string } }>();
    const read = vi.spyOn(github, 'github').mockImplementation(endpoint => notes.get(endpoint));
    const publish = vi.spyOn(publication, 'publishReviewComment').mockImplementation((settings, _pr, sha, verdict, text, request, marker = 'Review') => {
      const id = marker === 'Review' ? 1 : 2;
      const url = comment + id;
      notes.set(`repos/${settings.repository}/issues/comments/${id}`, {
        html_url: url, body: publication.decisionCommentBody(sha, verdict, text, request, marker), user: { login: settings.bodyWriter },
      });
      return url;
    });

    expect(decisionRoute(path, 'acceptance')).toMatchObject({ role: 'acceptor', positive: 'accept' });
    const accept = (threadId: string) => publishWorkflowDecision(path, assignment, candidate, 'acceptance', { threadId, environment });
    await expect(accept('acceptor')).rejects.toThrow('published positive review');
    verify.mockResolvedValue({ head, verdict: 'approve', notes: 'Review passed.' });
    const review = (threadId: string) => publishWorkflowDecision(path, assignment, candidate, 'review', { threadId, environment });
    await expect(publishWorkflowDecision(path, assignment, candidate, 'review', { threadId: 'reviewer', environment: 'foreign' })).rejects.toThrow('another environment');
    verify.mockResolvedValueOnce({ head: 'b'.repeat(40), verdict: 'approve', notes: 'Different candidate.' });
    await expect(review('reviewer')).rejects.toThrow('does not identify the candidate head');
    currentScope.mockResolvedValueOnce({ ...assignment, requirements: 'changed scope' });
    await expect(review('reviewer')).rejects.toThrow('Approved requirements changed');
    await expect(review(worker.threadId)).rejects.toThrow('independent threads');
    expect(publish).not.toHaveBeenCalled();
    await expect(publishWorkflowDecision(path, assignment, candidate, 'review', { threadId: 'reviewer' })).resolves.toEqual({ approved: true, publication: comment + 1 });
    verify.mockResolvedValue({ head, verdict: 'approve', notes: 'Different evidence.' });
    await expect(review('reviewer')).rejects.toThrow('different decision is already recorded');
    verify.mockResolvedValue({ head, verdict: 'accept', notes: '## Checked\nAll criteria passed.' });
    await expect(accept('reviewer')).rejects.toThrow('independent threads');
    await expect(accept('acceptor')).resolves.toEqual({ approved: true, publication: comment + 2 });
    expect(publish).toHaveBeenCalledTimes(2);
    await expect(checkWorkflowDeliveryAdmission(path, assignment, candidate)).resolves.toMatchObject({
      review: comment + 1, acceptance: comment + 2, ci: { status: 'success', tested: head },
    });
    checkCi.mockResolvedValueOnce({ ...verifiedCi, status: 'stale', reason: 'pr_identity_changed' });
    await expect(checkWorkflowDeliveryAdmission(path, assignment, candidate)).rejects.toThrow('pr_identity_changed');
    read.mockReturnValueOnce({ html_url: comment + 1, body: 'Edited', user: { login: contract.bodyWriter } });
    await expect(checkWorkflowDeliveryAdmission(path, assignment, candidate)).rejects.toThrow('no longer matches');
    const approval = vi.spyOn(management, 'requireWorkflowApproval').mockResolvedValueOnce({ publication: 'https://github.com/team/target/pull/18#issuecomment-1', notes: 'Review passed.' });
    await expect(checkWorkflowDeliveryAdmission(path, assignment, candidate)).rejects.toThrow('does not belong to the candidate PR');
    approval.mockRestore();
  });
});
