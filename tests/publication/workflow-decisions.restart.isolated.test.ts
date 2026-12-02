import { writeFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { stringify } from 'yaml';
import * as ci from '../../src/ci/workflow-ci.js';
import * as comments from '../../src/cli/verb-publication.js';
import * as github from '../../src/pr/observation.js';
import { publishWorkflowDecision, restoreWorkflowDecision } from '../../src/publication/workflow-decisions.js';
import { launchManagement } from '../../src/runtime/restart-management.js';
import { resumeQueueCandidates, saveQueueCandidateOnStop } from '../../src/runtime/saved-queue-candidate.js';
import { stopManagement } from '../../src/runtime/management-state.js';
import * as receipts from '../../src/runtime/workflow-receipts.js';
import * as admission from '../../src/task/workflow-task-admission.js';
import { withStartupFixture } from '../fixtures/onboarding/startup.js';
import { recordFixtureQueuedRecovery, selectFixtureDecisionRoles } from '../fixtures/onboarding/workflow-decisions.js';
import { writeT3WorkflowJournal } from '../fixtures/workflow-implementation/journal.js';

const head = 'a'.repeat(40);
const revision = { base: 'b'.repeat(40), tested: 'c'.repeat(40) };
const run = { runId: 'parent', workflow: 'i247-management', status: 'completed' };
const candidateRef = { repository: 'team/target', pr: 17, head };

function installDecisionTransport() {
  const recorded = new Map<string, unknown>();
  vi.spyOn(github, 'verifyBodyWriter').mockImplementation(() => {});
  vi.spyOn(github, 'github').mockImplementation(endpoint => recorded.get(endpoint));
  return vi.spyOn(comments, 'publishReviewComment').mockImplementation((settings, pr, sha, verdict, notes, request, marker = 'Review') => {
    const id = recorded.size + 1;
    const html_url = `https://github.com/${settings.repository}/pull/${pr}#issuecomment-${id}`;
    recorded.set(`repos/${settings.repository}/issues/comments/${id}`, {
      html_url, created_at: '2026-03-01T00:00:00Z', user: { login: settings.bodyWriter },
      body: comments.decisionCommentBody(sha, verdict, notes, request, marker),
    });
    return html_url;
  });
}

it('keeps a published review and a completed but unpublished acceptance through STOP', async () => {
  await withStartupFixture(async ({ config, path, root }) => {
    const issue = 878;
    const { key, assignment, candidate } = await prepareCandidate(config, path, root, issue);
    const scope = vi.spyOn(admission, 'assignWorkflowTask').mockResolvedValue(assignment);
    const agent = vi.spyOn(receipts, 'verifyTaskAgentReceipt');
    vi.spyOn(ci, 'checkWorkflowCi').mockResolvedValue({
      ...revision, status: 'success', reason: 'verified', run: 'run', runId: 42,
      wait: false, waitMs: 1000, waitMaxMs: 1000, timeoutMs: 1000, attempts: 1, rework: null, retryable: false,
    });
    const post = installDecisionTransport();
    try {
      agent.mockResolvedValueOnce({ head, ...revision, verdict: 'approve', notes: 'Reviewed.' });
      const published = await publishWorkflowDecision(path, assignment, candidate, 'review', { threadId: 'reviewer' });
      await expect(restoreWorkflowDecision(path, assignment, candidate, 'review', revision)).resolves.toEqual(published);
      await stopManagement(config, key);
      agent.mockResolvedValueOnce({ head, ...revision, verdict: 'accept', notes: '## Checked\nVerified acceptance.' });
      await expect(publishWorkflowDecision(path, assignment, candidate, 'acceptance', { threadId: 'acceptor' })).rejects.toThrow('STOP is active');
      expect(post).toHaveBeenCalledOnce();
      await saveQueueCandidateOnStop(path, assignment, { ...revision, runId: 42, delivery: false, stage: 'review' });
      writeT3WorkflowJournal(root, [{ run: { ...run, parentRunId: null }, steps: [] }], run.runId);
      await launchManagement(config, path, key, () => ({ ...run, runId: 'next', status: 'running' }));
      const moved = { ...assignment, run: 'next/issue-878' };
      scope.mockResolvedValue(moved);
      expect(await resumeQueueCandidates(path, 'next', { threadId: 'coordinator', environment: 'fixture' }))
        .toMatchObject([{ assignment: moved, candidate, progress: { ...revision, stage: 'review' } }]);
      await expect(restoreWorkflowDecision(path, moved, candidate, 'review', { ...revision, base: head })).resolves.toBeNull();
      await expect(restoreWorkflowDecision(path, moved, candidate, 'review', revision)).resolves.toEqual(published);
      await expect(restoreWorkflowDecision(path, moved, candidate, 'acceptance', revision)).resolves.toMatchObject({ approved: true });
      expect(post).toHaveBeenCalledTimes(2);
      expect(agent).toHaveBeenCalledTimes(2);
      const signal = AbortSignal.abort(new Error('Cancelled receipt read'));
      await expect(restoreWorkflowDecision(path, moved, candidate, 'review', revision, signal)).rejects.toThrow('Cancelled receipt read');
    } finally { vi.restoreAllMocks(); vi.unstubAllEnvs(); }
  });
});

async function prepareCandidate(config: Parameters<typeof selectFixtureDecisionRoles>[0], path: string, root: string, issue: number) {
  selectFixtureDecisionRoles(config, { issue, environment: 'fixture', project: 'fixture', scopeLabel: 'Approved scope' });
  const result = await recordFixtureQueuedRecovery(config, path, root, {
    runId: run.runId, issue, requirements: 'approved', candidate: candidateRef, worker: { threadId: 'worker', environment: 'fixture' },
  });
  writeFileSync(path, stringify(config));
  return result;
}
