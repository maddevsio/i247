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
import { assertManagementRunning, currentManagementRun, managementKey, requireWorkflowAcceptanceRefusal, requireWorkflowApproval, saveWorkflowDecision, type WorkflowAssignment, type WorkflowCandidate, type WorkflowDecision, type WorkflowDecisionRevision } from '../runtime/management-state.js';
import { assignWorkflowTask } from '../task/workflow-task-admission.js';
import { verifyAcceptanceRetryAgent, verifyRejectedAcceptance, verifyTaskAgentReceipt } from '../runtime/workflow-receipts.js';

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
  const selected = plannedDecision(configPath, purpose);
  const thread = decisionThread(selected, purpose, receipt);
  const response = await verifyTaskAgentReceipt(assignment.run, `decision-${purpose}`, thread, `briefing-${purpose}`);
  return publishVerifiedDecision(configPath, assignment, candidate, { selected, purpose, thread, response });
}

export function acceptanceRetryKey(assignment: WorkflowAssignment, candidate: WorkflowCandidate, revision: WorkflowDecisionRevision) {
  return `i247-acceptance-retry-${decisionRequest(assignment, candidate, 'acceptance', true, revision)}`;
}

export async function acceptanceRetryReady(configPath: string, assignment: WorkflowAssignment, candidate: WorkflowCandidate) {
  await requireCurrentScope(configPath, assignment);
  const revision = decisionRevision(await requireCurrentCi(configPath, assignment, candidate));
  await verifyPublishedApproval(configPath, assignment, candidate, 'review', plannedDecision(configPath, 'review'), revision);
  const rejection = await originalAcceptanceRefusal(configPath, assignment, candidate);
  return { ...decisionRoute(configPath, 'acceptance'), project: loadConfig(configPath).t3!.management!.params.project, rejection, ...revision };
}

function recordedAcceptanceRetry(configPath: string, assignment: WorkflowAssignment, candidate: WorkflowCandidate, revision: WorkflowDecisionRevision) {
  return currentManagementRun(loadConfig(configPath), managementKey(configPath), acceptanceRetryKey(assignment, candidate, revision));
}

export async function acceptanceRetryRoute(configPath: string, assignment: WorkflowAssignment, candidate: WorkflowCandidate, revision: WorkflowDecisionRevision, execution: string) {
  if (await recordedAcceptanceRetry(configPath, assignment, candidate, revision) !== execution) return null;
  const route = await acceptanceRetryReady(configPath, assignment, candidate);
  decisionRevision(route, revision);
  return route;
}

export async function publishAcceptanceRetry(configPath: string, assignment: WorkflowAssignment, candidate: WorkflowCandidate, revision: WorkflowDecisionRevision, receipt: AgentThread) {
  const selected = plannedDecision(configPath, 'acceptance');
  const thread = decisionThread(selected, 'acceptance', receipt);
  const run = await recordedAcceptanceRetry(configPath, assignment, candidate, revision);
  const response = await verifyAcceptanceRetryAgent(run, thread);
  decisionRevision(response, revision);
  await originalAcceptanceRefusal(configPath, assignment, candidate);
  return publishVerifiedDecision(configPath, assignment, candidate, { selected, purpose: 'acceptance', thread, response, retry: true });
}

async function originalAcceptanceRefusal(configPath: string, assignment: WorkflowAssignment, candidate: WorkflowCandidate) {
  const acceptance = plannedDecision(configPath, 'acceptance');
  const { config, contract, policy } = acceptance;
  const verdict = policy.verdicts.negative;
  const previous = await requireWorkflowAcceptanceRefusal(config, managementKey(configPath), assignment, candidate, verdict);
  const revision = revisionSchema.safeParse(previous.revision);
  const rejection = verifyPublication(assignment, candidate, 'acceptance', { ...previous, verdict, revision: revision.success ? revision.data : undefined, retry: false, marker: policy.marker, writer: contract.bodyWriter });
  await verifyRejectedAcceptance(assignment.run, rejection);
  return rejection;
}

function decisionThread({ config, contract, role }: ReturnType<typeof plannedDecision>, purpose: Purpose, receipt: AgentThread) {
  const environment = config.t3?.environmentId;
  if (!environment || (receipt.environment && receipt.environment !== environment)) throw new VerbRefusal('Decision receipt belongs to another environment.');
  const thread = { threadId: receipt.threadId, environment };
  authorize(config, { role, sessionId: thread.threadId }, decisionPermission(contract, purpose));
  return thread;
}

async function publishVerifiedDecision(configPath: string, assignment: WorkflowAssignment, candidate: WorkflowCandidate, {
  selected, purpose, thread, response, retry = false,
}: { selected: ReturnType<typeof plannedDecision>; purpose: Purpose; thread: WorkflowDecision['thread']; response: unknown; retry?: boolean }) {
  const { config, contract, policy } = selected;
  const observed = submission.parse(response);
  if (observed.head !== candidate.head) throw new VerbRefusal('Decision does not identify the candidate head.');
  validateDecisionNotes(policy, observed.verdict, observed.notes);
  requireReleasedWriter(contract.testFixture, configPath);
  const settings = readinessForIssue(contract, assignment.issue);
  const key = managementKey(configPath);
  const revision = { base: observed.base, tested: observed.tested };
  const decision = { purpose, revision, thread, verdict: observed.verdict, notes: observed.notes };
  const slot = retry ? 'acceptance-retry' : purpose;
  const request = decisionRequest(assignment, candidate, purpose, retry, revision);
  const publication = await withIssueWriter(candidate.repository, candidate.pr, async () => {
    await requireCurrentScope(configPath, assignment);
    decisionRevision(await requireCurrentCi(configPath, assignment, candidate), revision);
    if (purpose === 'acceptance') {
      await verifyPublishedApproval(configPath, assignment, candidate, 'review', plannedDecision(configPath, 'review'), revision);
    }
    await saveWorkflowDecision(config, key, assignment, candidate, decision, undefined, slot);
    decisionRevision(await requireCurrentCi(configPath, assignment, candidate), revision);
    verifyBodyWriter(settings);
    assertManagementRunning(config, configPath);
    return publishReviewComment(settings, candidate.pr, candidate.head, decision.verdict, decisionNotes(decision.notes, revision), request, policy.marker);
  });
  await saveWorkflowDecision(config, key, assignment, candidate, decision, publication, slot);
  return { approved: decision.verdict === policy.verdicts.positive, publication };
}

function decisionRequest(assignment: WorkflowAssignment, candidate: WorkflowCandidate, purpose: Purpose, retry = false, revision?: WorkflowDecisionRevision) {
  const identity = [assignment.run, purpose, candidate.head];
  if (revision) identity.push(revision.base, revision.tested);
  if (retry) identity.push('retry', candidate.repository, String(candidate.pr));
  return createHash('sha256').update(JSON.stringify(identity)).digest('hex');
}

function decisionNotes(notes: string, revision: WorkflowDecisionRevision) {
  return `${notes}\n\nCI base SHA: \`${revision.base}\`\n\nCI tested SHA: \`${revision.tested}\``;
}

function decisionRevision(ci: unknown, observed?: WorkflowDecisionRevision) {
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

async function verifyPublishedApproval(configPath: string, assignment: WorkflowAssignment, candidate: WorkflowCandidate, purpose: Purpose,
  { config, contract, policy }: ReturnType<typeof plannedDecision>, revision: WorkflowDecisionRevision) {
  const verdict = policy.verdicts.positive;
  const approved = await requireWorkflowApproval(config, managementKey(configPath), assignment, candidate, purpose, verdict, revision);
  return verifyPublication(assignment, candidate, purpose, { ...approved, verdict, revision, marker: policy.marker, writer: contract.bodyWriter });
}

function verifyPublication(assignment: WorkflowAssignment, candidate: WorkflowCandidate, purpose: Purpose, receipt: {
  publication: string; notes: string; verdict: string; revision?: WorkflowDecisionRevision; retry: boolean; marker: string; writer: string;
}) {
  const url = new URL(receipt.publication);
  const id = /^#issuecomment-([1-9]\d*)$/.exec(url.hash)?.[1];
  if (url.origin !== 'https://github.com' || url.pathname.toLowerCase() !== `/${candidate.repository}/pull/${candidate.pr}`.toLowerCase() || !id) {
    throw new VerbRefusal(`Published ${purpose} link does not belong to the candidate PR.`);
  }
  const observed = commentSchema.parse(github(`repos/${candidate.repository}/issues/comments/${id}`));
  const notes = receipt.revision ? decisionNotes(receipt.notes, receipt.revision) : receipt.notes;
  const request = decisionRequest(assignment, candidate, purpose, receipt.retry, receipt.revision);
  const expected = decisionCommentBody(candidate.head, receipt.verdict, notes, request, receipt.marker);
  if (observed.html_url !== receipt.publication || observed.user.login !== receipt.writer || observed.body !== expected) {
    throw new VerbRefusal(`Published ${purpose} no longer matches the recorded decision.`);
  }
  return receipt.publication;
}

export async function checkWorkflowDeliveryAdmission(configPath: string, assignment: WorkflowAssignment, candidate: WorkflowCandidate) {
  await requireCurrentScope(configPath, assignment);
  const revision = decisionRevision(await requireCurrentCi(configPath, assignment, candidate));
  const review = await verifyPublishedApproval(configPath, assignment, candidate, 'review', plannedDecision(configPath, 'review'), revision);
  const acceptance = await verifyPublishedApproval(configPath, assignment, candidate, 'acceptance', plannedDecision(configPath, 'acceptance'), revision);
  const ci = await requireCurrentCi(configPath, assignment, candidate);
  decisionRevision(ci, revision);
  return { review, acceptance, ci };
}
