import { reviewBeforeCi } from '../config/workflow.js';
import { decisionRecoveryGrant } from '../runtime/decision-recovery-grant.js';
import { runWorkflowCheck } from '../runtime/workflow-check-process.js';
import { t3Environment, t3Project } from '../config/t3-selectors.js';
import { z } from 'zod';
import { checkWorkflowCi } from '../ci/workflow-ci.js';
import { publishReviewComment, reconcileDecisionComment } from '../cli/verb-publication.js';
import { authorize } from '../config/authorization.js';
import { loadConfig } from '../config/file.js';
import { decisionPermission, decisionsFor, validateDecisionNotes } from '../config/decision-policy.js';
import { commitShaSchema } from '../model/commit-sha.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { readinessForIssue, verifyBodyWriter } from '../pr/observation.js';
import { decisionNotes, decisionRequest, verifyWorkflowDecisionComment } from './workflow-decision-comment.js';
import { withIssueWriter } from '../publication/issue-writer.js';
import { requireWorkflowWriter } from '../task/writer-release.js';
import { assertManagementRunning, currentManagementRun, managementKey, requireWorkflowAcceptanceRefusal, requireWorkflowApproval, saveWorkflowDecision, withWorkflowCandidate, type WorkflowAssignment, type WorkflowCandidate, type WorkflowDecision, type WorkflowDecisionRevision } from '../runtime/management-state.js';
import { assignWorkflowTask, assertCurrentWorkflowScope } from '../task/workflow-task-admission.js';
import { verifyAcceptanceRetryAgent, verifyRejectedAcceptance, verifyTaskAgentReceipt } from '../runtime/workflow-receipts.js';

type Purpose = WorkflowDecision['purpose'];
const revisionSchema = z.object({ base: commitShaSchema, tested: commitShaSchema });
const decisionText = z.object({ verdict: z.string().min(1), notes: z.string().trim().min(1) });
const submission = revisionSchema.extend({ head: commitShaSchema, ...decisionText.shape });
type ReviewContext = WorkflowDecisionRevision & { correction?: boolean };

function validatedDecisionText(policy: ReturnType<typeof plannedDecision>['policy'], response: unknown) {
  const parsed = decisionText.safeParse(response);
  if (!parsed.success) {
    const fields = parsed.error.issues.map(issue => String(issue.path[0] ?? 'response')).join(', ');
    throw new VerbRefusal(`Invalid ${fields}. Submit an object with a nonempty notes string and a verdict string.`);
  }
  if (![policy.verdicts.positive, policy.verdicts.negative].includes(parsed.data.verdict)) {
    throw new VerbRefusal(`Invalid verdict. Choose ${policy.verdicts.positive} or ${policy.verdicts.negative}.`);
  }
  validateDecisionNotes(policy, parsed.data.verdict, parsed.data.notes);
  return parsed.data;
}

export function validateWorkflowDecision(configPath: string, purpose: Purpose, response: unknown) {
  try {
    validatedDecisionText(plannedDecision(configPath, purpose).policy, response);
    return null;
  } catch (error) {
    if (!(error instanceof VerbRefusal)) throw error;
    return error.message;
  }
}

const savedDecision = z.object({ threadId: z.string(), environment: z.string(), originRun: z.string().nullable(), verdict: z.string(), notes: z.string() });
type AgentThread = { threadId: string; environment?: string };

function plannedDecision(configPath: string, purpose: Purpose, config = loadConfig(configPath)) {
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

export async function publishWorkflowDecision(configPath: string, assignment: WorkflowAssignment, candidate: WorkflowCandidate, purpose: Purpose, receipt: AgentThread, attempt = 0, recheck?: number, signal?: AbortSignal, observedRevision?: ReviewContext): Promise<{ approved: boolean; publication: string }> {
  if (signal) return runWorkflowCheck(new URL(import.meta.url), 'publishWorkflowDecision', [configPath, assignment, candidate, purpose, receipt, attempt, recheck ?? 0, null, observedRevision ?? null], signal);
  const selected = plannedDecision(configPath, purpose);
  const thread = decisionThread(selected, purpose, receipt);
  const original = attempt ? `${purpose}-${attempt}` : purpose;
  const step = recheck ? `${purpose}-recheck-${recheck}${attempt ? `-${attempt}` : ''}` : original;
  const decisionStep = observedRevision?.correction ? `decision-${step}-correction` : `decision-${step}`;
  const response = await verifyTaskAgentReceipt(assignment.run, decisionStep, thread, `briefing-${step}`, ...(recheck ? [recheck] : []));
  const decision = observedRevision
    ? { ...validatedDecisionText(selected.policy, response), ...revisionSchema.parse(observedRevision), head: candidate.head }
    : response;
  return publishVerifiedDecision(configPath, assignment, candidate, { selected, purpose, thread, response: decision, recheck });
}

export async function restoreWorkflowDecision(configPath: string, assignment: WorkflowAssignment, candidate: WorkflowCandidate, purpose: Purpose, revision: WorkflowDecisionRevision, signal?: AbortSignal): Promise<{ approved: boolean; publication: string } | null> {
  if (signal) return runWorkflowCheck(new URL(import.meta.url), 'restoreWorkflowDecision', [configPath, assignment, candidate, purpose, revision], signal);
  const selected = plannedDecision(configPath, purpose);
  const saved = await withWorkflowCandidate(selected.config, managementKey(configPath), assignment, candidate, database => database.prepare(`
    SELECT thread AS threadId, environment, verdict, notes, origin_run AS originRun
    FROM workflow_revision_decision WHERE run = ? AND purpose = ? AND head = ? AND base = ? AND tested = ?
  `).get(assignment.run, purpose, candidate.head, revision.base, revision.tested));
  if (!saved) return null;
  const receipt = savedDecision.parse(saved);
  const thread = decisionThread(selected, purpose, receipt);
  const response = { head: candidate.head, ...revision, verdict: receipt.verdict, notes: receipt.notes };
  return publishVerifiedDecision(configPath, assignment, candidate, { selected, purpose, thread, response, originRun: receipt.originRun ?? undefined });
}

export async function publishRecoveredDecision(configPath: string, assignment: WorkflowAssignment, candidate: WorkflowCandidate) {
  const config = loadConfig(configPath);
  const recovery = await decisionRecoveryGrant(config, configPath, assignment);
  const { checkpoint: { purpose, run, thread: receipt, result: response } } = recovery;
  const selected = plannedDecision(configPath, purpose, config);
  const thread = decisionThread(selected, purpose, { threadId: receipt.threadId, environment: receipt.environment ?? undefined });
  return { run, ...await publishVerifiedDecision(configPath, assignment, candidate, { selected, purpose, thread, response, recovery }) };
}

export function acceptanceRetryKey(assignment: WorkflowAssignment, candidate: WorkflowCandidate, revision: WorkflowDecisionRevision) {
  return `i247-acceptance-retry-${decisionRequest(assignment, candidate, 'acceptance', true, revision)}`;
}

export async function acceptanceRetryReady(configPath: string, assignment: WorkflowAssignment, candidate: WorkflowCandidate) {
  await requireCurrentScope(configPath, assignment);
  const revision = decisionRevision(await requireCurrentCi(configPath, assignment, candidate));
  await verifyPublishedApproval(configPath, assignment, candidate, 'review', plannedDecision(configPath, 'review'), revision);
  const rejection = await originalAcceptanceRefusal(configPath, assignment, candidate);
  return { ...decisionRoute(configPath, 'acceptance'), project: t3Project(loadConfig(configPath))!, rejection, ...revision };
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
  return publishVerifiedDecision(configPath, assignment, candidate, { selected, purpose: 'acceptance', thread, response, retryRun: run });
}

async function originalAcceptanceRefusal(configPath: string, assignment: WorkflowAssignment, candidate: WorkflowCandidate) {
  const acceptance = plannedDecision(configPath, 'acceptance');
  const { config, contract, policy } = acceptance;
  const verdict = policy.verdicts.negative;
  const previous = await requireWorkflowAcceptanceRefusal(config, managementKey(configPath), assignment, candidate, verdict);
  const revision = revisionSchema.safeParse(previous.revision);
  const rejection = verifyWorkflowDecisionComment(assignment, candidate, 'acceptance', { ...previous, verdict, revision: revision.success ? revision.data : undefined, retry: false, marker: policy.marker, writer: contract.bodyWriter }).html_url;
  await verifyRejectedAcceptance(assignment.run, rejection);
  return rejection;
}

function decisionThread({ config, contract, role }: ReturnType<typeof plannedDecision>, purpose: Purpose, receipt: AgentThread) {
  const environment = t3Environment(config);
  if (!environment || (receipt.environment && receipt.environment !== environment)) throw new VerbRefusal('Decision receipt belongs to another environment.');
  const thread = { threadId: receipt.threadId, environment };
  authorize(config, { role, sessionId: thread.threadId }, decisionPermission(contract, purpose));
  return thread;
}

async function publishVerifiedDecision(configPath: string, assignment: WorkflowAssignment, candidate: WorkflowCandidate, {
  selected, purpose, thread, response, retryRun, recovery, recheck, originRun,
}: { selected: ReturnType<typeof plannedDecision>; purpose: Purpose; thread: WorkflowDecision['thread']; response: unknown; retryRun?: string; recheck?: number; recovery?: Awaited<ReturnType<typeof decisionRecoveryGrant>>; originRun?: string }) {
  const { config, contract, policy } = selected;
  const observed = submission.parse(response);
  if (observed.head !== candidate.head) throw new VerbRefusal('Decision does not identify the candidate head.');
  validateDecisionNotes(policy, observed.verdict, observed.notes);
  const retry = retryRun !== undefined;
  const settings = readinessForIssue(contract, assignment.issue);
  const key = managementKey(configPath);
  const revision = { base: observed.base, tested: observed.tested };
  const decision = { purpose, revision, thread, verdict: observed.verdict, notes: observed.notes };
  const slot = retry ? 'acceptance-retry' : purpose;
  const request = decisionRequest({ ...assignment, run: originRun ?? assignment.run }, candidate, purpose, retry, revision);
  const queued = !retry && assignment.run.endsWith(`/issue-${assignment.issue}`);
  const admitWriter = () => recovery ? recovery.verify()
    : requireWorkflowWriter(config, configPath, retryRun ?? assignment.run, retryRun ? 'i247-retry-acceptance' : 'task', recheck);
  const allowIncompleteCi = purpose === 'review' && (!recheck || config.workflow?.management !== undefined) && reviewBeforeCi(config);
  const requireRevision = async () => decisionRevision(await requireCurrentCi(configPath, assignment, candidate, allowIncompleteCi), revision);
  const publication = await withIssueWriter(candidate.repository, candidate.pr, async () => {
    await requireCurrentScope(configPath, assignment);
    await requireRevision();
    if (purpose === 'acceptance') {
      await verifyPublishedApproval(configPath, assignment, candidate, 'review', plannedDecision(configPath, 'review'), revision);
    }
    await admitWriter();
    const saved = await saveWorkflowDecision(config, key, assignment, candidate, decision, undefined, slot);
    if (saved) return verifyWorkflowDecisionComment(assignment, candidate, purpose, {
      ...decision, publication: saved, retry, marker: policy.marker, writer: contract.bodyWriter, originRun,
    }).html_url;
    await requireRevision();
    verifyBodyWriter(settings);
    await admitWriter();
    assertManagementRunning(config, configPath);
    const comment = [settings, candidate.pr, candidate.head, decision.verdict, decisionNotes(decision.notes, revision), request, policy.marker] as const;
    const url = recovery ? await reconcileDecisionComment(...comment, admitWriter) : publishReviewComment(...comment);
    await saveWorkflowDecision(config, key, assignment, candidate, decision, url, slot, queued);
    return url;
  }).catch(async (error: unknown) => {
    if (queued && error instanceof Error && error.message === 'STOP is active for this installation.') {
      await saveWorkflowDecision(config, key, assignment, candidate, decision, undefined, slot, true);
    }
    throw error;
  });
  return { approved: decision.verdict === policy.verdicts.positive, publication };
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
  assertCurrentWorkflowScope(await assignWorkflowTask(configPath, assignment.issue), assignment, 'decision or delivery admission');
}

async function requireCurrentCi(configPath: string, assignment: WorkflowAssignment, candidate: WorkflowCandidate, allowIncomplete = false) {
  const ci = await checkWorkflowCi(configPath, assignment, candidate, false);
  if (ci.status !== 'success' && !(allowIncomplete && ['pending', 'no-run', 'failure', 'cancelled'].includes(ci.status))) throw new VerbRefusal(`Decision and delivery admission require current exact-candidate CI: ${ci.reason}`);
  return ci;
}

async function verifyPublishedApproval(configPath: string, assignment: WorkflowAssignment, candidate: WorkflowCandidate, purpose: Purpose,
  { config, contract, policy }: ReturnType<typeof plannedDecision>, revision: WorkflowDecisionRevision) {
  const verdict = policy.verdicts.positive;
  const approved = await requireWorkflowApproval(config, managementKey(configPath), assignment, candidate, purpose, verdict, revision);
  return verifyWorkflowDecisionComment(assignment, candidate, purpose, { ...approved, verdict, revision, marker: policy.marker, writer: contract.bodyWriter }).html_url;
}

export async function checkWorkflowDeliveryAdmission(configPath: string, assignment: WorkflowAssignment, candidate: WorkflowCandidate, signal?: AbortSignal): Promise<{
  review: string; acceptance: string; ci: Awaited<ReturnType<typeof checkWorkflowCi>>;
}> {
  if (signal) return runWorkflowCheck(new URL(import.meta.url), 'checkWorkflowDeliveryAdmission', [configPath, assignment, candidate], signal);
  await requireCurrentScope(configPath, assignment);
  const revision = decisionRevision(await requireCurrentCi(configPath, assignment, candidate));
  const approvals = await checkWorkflowBatchApprovals(configPath, assignment, candidate, revision);
  const ci = await requireCurrentCi(configPath, assignment, candidate);
  decisionRevision(ci, revision);
  return { ...approvals, ci };
}

export async function checkWorkflowBatchApprovals(configPath: string, assignment: WorkflowAssignment, candidate: WorkflowCandidate, revision: WorkflowDecisionRevision) {
  await requireCurrentScope(configPath, assignment);
  return verifyRecordedDeliveryApprovals(configPath, assignment, candidate, revision);
}

export async function verifyRecordedDeliveryApprovals(configPath: string, assignment: WorkflowAssignment, candidate: WorkflowCandidate, revision: WorkflowDecisionRevision) {
  const review = await verifyPublishedApproval(configPath, assignment, candidate, 'review', plannedDecision(configPath, 'review'), revision);
  const config = loadConfig(configPath);
  const stages = config.workflow?.management ? Object.values(config.workflow.stages) : null;
  const needsAcceptance = !stages || stages.some(({ owner }) => 'decision' in owner && owner.decision === 'acceptance');
  const acceptance = needsAcceptance
    ? await verifyPublishedApproval(configPath, assignment, candidate, 'acceptance', plannedDecision(configPath, 'acceptance', config), revision)
    : '';
  return { review, acceptance };
}
