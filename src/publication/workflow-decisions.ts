import { createHash } from 'node:crypto';
import { z } from 'zod';
import { checkWorkflowCi } from '../ci/workflow-ci.js';
import { decisionCommentBody, publishReviewComment } from '../cli/verb-publication.js';
import { authorize } from '../config/authorization.js';
import { loadConfig } from '../config/config-file.js';
import { decisionPermission, decisionsFor, validateDecisionNotes } from '../config/decision-policy.js';
import { commitShaSchema } from '../model/commit-sha.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { github, readinessForIssue, verifyBodyWriter } from '../pr/pr-observation.js';
import { withIssueWriter } from '../publication/issue-writer.js';
import { requireReleasedWriter } from '../task/writer-release.js';
import { assertManagementRunning, managementKey, requireWorkflowApproval, saveWorkflowDecision, type WorkflowAssignment, type WorkflowCandidate, type WorkflowDecision, type WorkflowDecisionRevision } from '../runtime/management-state.js';
import { assignWorkflowTask } from '../task/workflow-task-admission.js';
import { verifyTaskAgentReceipt } from '../runtime/workflow-receipts.js';

type Purpose = WorkflowDecision['purpose'];
const commentSchema = z.object({ html_url: z.url(), body: z.string(), user: z.object({ login: z.string() }) });
const revisionSchema = z.object({ base: commitShaSchema, tested: commitShaSchema });
const submission = revisionSchema.extend({ head: commitShaSchema, verdict: z.string().min(1), notes: z.string().trim().min(1) });
type AgentThread = { threadId: string; environment?: string };

function plannedDecision(configPath: string, purpose: Purpose) {
  const config = loadConfig(configPath);
  const contract = config.githubReadiness;
  const policy = contract && decisionsFor(contract)[purpose];
  if (!contract || !policy || policy.kind !== 'agent' || policy.roles.length !== 1) {
    throw new VerbRefusal(`The workflow requires one configured agent for ${purpose}.`);
  }
  return { config, contract, policy, role: policy.roles[0] };
}

export function decisionRoute(configPath: string, purpose: Purpose) {
  const { config, policy, role } = plannedDecision(configPath, purpose);
  assertManagementRunning(config, configPath);
  const profile = config.profiles[config.roles[role].profile];
  return { role, model: { instanceId: profile.provider, model: profile.model }, ...policy.verdicts };
}

export async function publishWorkflowDecision(configPath: string, assignment: WorkflowAssignment, candidate: WorkflowCandidate, purpose: Purpose, receipt: AgentThread) {
  const { config, contract, policy, role } = plannedDecision(configPath, purpose);
  const environment = config.t3?.environmentId;
  if (!environment || (receipt.environment && receipt.environment !== environment)) throw new VerbRefusal('Decision receipt belongs to another environment.');
  const thread = { threadId: receipt.threadId, environment };
  authorize(config, { role, sessionId: thread.threadId }, decisionPermission(contract, purpose));
  const observed = submission.parse(await verifyTaskAgentReceipt(assignment.run, `decision-${purpose}`, thread, `briefing-${purpose}`));
  if (observed.head !== candidate.head) throw new VerbRefusal('Decision does not identify the candidate head.');
  validateDecisionNotes(policy, observed.verdict, observed.notes);
  await requireCurrentScope(configPath, assignment);
  requireReleasedWriter(contract.testFixture, configPath);
  const settings = readinessForIssue(contract, assignment.issue);
  verifyBodyWriter(settings);
  const key = managementKey(configPath);
  const { decision, publication } = await withIssueWriter(candidate.repository, candidate.pr, async () => {
    const revision = requireDecisionRevision(await requireCurrentCi(configPath, assignment, candidate), observed);
    if (purpose === 'acceptance') {
      const review = plannedDecision(configPath, 'review');
      await verifyPublishedApproval(configPath, assignment, candidate, 'review', review, revision);
    }
    const decision = { purpose, revision, thread, verdict: observed.verdict, notes: observed.notes };
    await saveWorkflowDecision(config, key, assignment, candidate, decision);
    requireDecisionRevision(await requireCurrentCi(configPath, assignment, candidate), revision);
    assertManagementRunning(config, configPath);
    const request = decisionRequest(assignment, candidate, purpose, revision);
    const publication = publishReviewComment(settings, candidate.pr, candidate.head, decision.verdict, decisionNotes(decision.notes, revision), request, policy.marker);
    return { decision, publication };
  });
  await saveWorkflowDecision(config, key, assignment, candidate, decision, publication);
  return { approved: decision.verdict === policy.verdicts.positive, publication };
}

function decisionRequest(assignment: WorkflowAssignment, candidate: WorkflowCandidate, purpose: Purpose, revision: WorkflowDecisionRevision) {
  return createHash('sha256').update(JSON.stringify([assignment.run, purpose, candidate.head, revision.base, revision.tested])).digest('hex');
}

function decisionNotes(notes: string, revision: WorkflowDecisionRevision) {
  return `${notes}\n\nCI base SHA: \`${revision.base}\`\n\nCI tested SHA: \`${revision.tested}\``;
}

function requireDecisionRevision(ci: Awaited<ReturnType<typeof requireCurrentCi>>, observed?: WorkflowDecisionRevision) {
  const revision = revisionSchema.safeParse(ci);
  if (!revision.success) throw new VerbRefusal('Decision and delivery require CI evidence with exact base and tested SHAs.');
  if (observed && (observed.base !== revision.data.base || observed.tested !== revision.data.tested)) {
    throw new VerbRefusal('Decision does not identify the current exact CI revision.');
  }
  return revision.data;
}

async function requireCurrentScope(configPath: string, assignment: WorkflowAssignment) {
  const current = await assignWorkflowTask(configPath, assignment.issue);
  if (current.run !== assignment.run || current.requirements !== assignment.requirements) {
    throw new VerbRefusal('Approved requirements changed before decision or delivery admission.');
  }
}

async function requireCurrentCi(configPath: string, assignment: WorkflowAssignment, candidate: WorkflowCandidate) {
  const ci = await checkWorkflowCi(configPath, assignment, candidate, false);
  if (ci.status !== 'success') throw new VerbRefusal(`Decision and delivery admission require current exact-candidate CI: ${ci.reason}`);
  return ci;
}

async function verifyPublishedApproval(configPath: string, assignment: WorkflowAssignment, candidate: WorkflowCandidate, purpose: Purpose, { config, contract, policy }: ReturnType<typeof plannedDecision>, revision: WorkflowDecisionRevision) {
  const verdict = policy.verdicts.positive;
  const approved = await requireWorkflowApproval(config, managementKey(configPath), assignment, candidate, purpose, verdict, revision);
  const url = new URL(approved.publication);
  const id = /^#issuecomment-([1-9]\d*)$/.exec(url.hash)?.[1];
  if (url.origin !== 'https://github.com' || url.pathname.toLowerCase() !== `/${candidate.repository}/pull/${candidate.pr}`.toLowerCase() || !id) {
    throw new VerbRefusal(`Published ${purpose} link does not belong to the candidate PR.`);
  }
  const observed = commentSchema.parse(github(`repos/${candidate.repository}/issues/comments/${id}`));
  const expected = decisionCommentBody(candidate.head, verdict, decisionNotes(approved.notes, revision), decisionRequest(assignment, candidate, purpose, revision), policy.marker);
  if (observed.html_url !== approved.publication || observed.user.login !== contract.bodyWriter || observed.body !== expected) {
    throw new VerbRefusal(`Published ${purpose} no longer matches the recorded decision.`);
  }
  return approved.publication;
}

export async function checkWorkflowDeliveryAdmission(configPath: string, assignment: WorkflowAssignment, candidate: WorkflowCandidate) {
  await requireCurrentScope(configPath, assignment);
  const ci = await requireCurrentCi(configPath, assignment, candidate);
  const revision = requireDecisionRevision(ci);
  const review = await verifyPublishedApproval(configPath, assignment, candidate, 'review', plannedDecision(configPath, 'review'), revision);
  const acceptance = await verifyPublishedApproval(configPath, assignment, candidate, 'acceptance', plannedDecision(configPath, 'acceptance'), revision);
  const finalCi = await requireCurrentCi(configPath, assignment, candidate);
  requireDecisionRevision(finalCi, revision);
  return { review, acceptance, ci: finalCi };
}
