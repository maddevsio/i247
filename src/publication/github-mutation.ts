import { requireCooperativePr } from '../pr/cooperative-pr.js';
import { activeRoutePresent, requireActiveRoute, requireIssueOwnership } from '../task/cooperative-ownership.js';
import { issueProtocolState } from './github-issue-records.js';
import { requirementReference } from './github-issue-outcome.js';
import { recordRequirementRevision } from './github-requirement-revision.js';
import { requireImplementerSlot } from '../task/capacity.js';
import { withIssueWriter } from './issue-writer.js';
import { taskFieldsDriver } from '../task-fields/driver.js';
import { admissionRefusal, ownershipDiagnosis, unknownOwnership } from '../task/state.js';
import { requireIntakeApproval } from '../task/intake-approval.js';
import { selectedConfigSource } from '../config/source.js';
import { readWorkflow } from '../config/workflow.js';
import { withIssueInstallation } from './installation-issue-state.js';
import { mutationPublication, mutationReceipt } from './mutation-receipt.js';
import { z } from 'zod';
import { authorize, type Actor } from '../config/authorization.js';
import type { FactoryConfig } from '../config/config.js';
import * as decisionNotes from '../config/decision-notes.js';
import { newTaskState } from '../task/metadata.js';
import { writeIssue } from './github-body-write.js';
import { refusePendingPublication, type BodyState } from './github-body.js';
import { requireDecisionAssignment } from '../task/github-decision-assignment.js';
import { rethrowGithubRateLimit } from '../github/process.js';
import { finishMutation, publicationError } from './github-publication.js';
import { digest, refreshRequirements, requirements } from './github-requirements.js';
import type { Decision, IssueResponse, Update } from '../task/github-update-input.js';
import { issueResponse, retryInput } from '../task/github-update-input.js';
import { github, observePull, readinessForIssue, verifyBodyWriter, type ReadinessConfig } from '../pr/observation.js';
import { invocationConfigFlag } from '../config/source.js';
import type { PublicationObservations } from '../pr/status.js';
import { retirePublications, supersedePublications } from './state.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { storedCommand } from '../cli/command-storage.js';
import { decisionPermission } from './decisions.js';

export function runMutation<T extends Update | Decision>(config: FactoryConfig, actor: Actor, raw: unknown,
  tool: 'github.update' | 'github.decision', schema: z.ZodType<T | z.infer<typeof retryInput>>,
  operation: (input: T, state: BodyState, settings: ReadinessConfig, now: string) => void, clock: () => Date = () => new Date(), observations?: PublicationObservations, complete = true): unknown {
  authorize(config, actor, tool);
  const input = schema.parse(raw);
  if (input.action === 'retry') return withIssueInstallation(config, () => retryMutation(config, actor, input, tool, observations, complete));
  authorizeOwnershipMutation(config, actor, input.action);
  const execute = () => withIssueInstallation(config, () => mutate(config, actor, input, (state, settings, now) => operation(input as T, state, settings, now), clock, observations, complete));
  if (input.action === 'assign' && config.tasks.maxActive !== undefined && config.githubReadiness) {
    return withIssueWriter(config.githubReadiness.repository, 0, execute);
  }
  return execute();
}

function mutate(config: FactoryConfig, actor: Actor, input: Update | Decision, operation: (state: BodyState, settings: ReadinessConfig, now: string) => void, clock: () => Date, observations?: PublicationObservations, complete = true) {
  const context = observeMutation(config, actor, input, observations);
  const { settings, endpoint, before, current } = context;
  if ('pr' in input) requireCooperativePr(config, input.pr, input.issue);
  const hash = digest({ actor, input });
  const previous = current?.requests.find(r => r.id === input.requestId);
  if (previous) {
    if (previous.digest !== hash) throw new VerbRefusal('Request ID already has a different actor or payload');
    return resumeMutation(current!, previous, context, actor, observations, complete);
  }
  if ((current?.version ?? 0) !== input.expectedVersion) throw new Error('Stale issue facts version; reconcile before explicit retry');
  if (input.action === 'assign') requireAssignmentAdmission(context);
  const now = clock().toISOString();
  validateFreshRequirements(current, input, before, settings);
  const state = createMutationState(context, now);
  operation(state, settings, now);
  if (input.action === 'assign') refreshRequirements(state, before.body, settings.taskSections);
  if (input.action === 'assign' || input.action === 'reconcile') recordRequirementRevision(settings, before.body, state);
  state.version = (current?.version ?? 0) + 1;  state.updatedAt = now;
  const publication = mutationPublication(input, state, settings);
  state.requests.push(mutationReceipt(config, input, actor, state, hash, publication, now));
  const readback = persistMutation(context, state, input, observations);
  return finishMutation(settings, endpoint, input.requestId, true, observations, complete, readback);
}

function observeMutation(config: FactoryConfig, actor: Actor, input: Update | Decision | z.infer<typeof retryInput>, observations?: PublicationObservations) {
  const project = (config.id === input.projectId) ? config : undefined;
  if (!project?.githubReadiness) throw new Error('Project has no GitHub readiness contract');
  const settings = readinessForIssue({ ...project.githubReadiness, installation: config, invocationConfigPath: selectedConfigSource(config, 'invocation'), workflow: readWorkflow(config, project), root: project.root, policy: project.policy, stalled: project.tasks.stall }, input.issue);
  if (input.action === 'record') decisionNotes.validateNotesLength(input.reason, project.policy.decisionNotesCharacters);
  if (!observations?.writerVerified) verifyBodyWriter(settings);
  if (observations) observations.writerVerified = true;
  const endpoint = `repos/${settings.repository}/issues/${input.issue}`;
  const { ownedLabels, rawIssue, before } = observeMutationIssue(project.policy, settings, endpoint, observations);
  if (before.number !== input.issue) throw new Error('GitHub returned another issue');
  const current = issueProtocolState(settings, before);
  requireMutationRoute(input.action, project.policy, ownedLabels, input.issue, current);
  supersedePublications(settings, current, observations?.candidate ? number => number === observations.candidate!.pull.number ? observations.candidate!.pull : observePull(settings, number) : undefined, before.body);
  refusePendingPublication(current, input.requestId, actor);
  return { settings, endpoint, before, current, config, rawIssue };
}

type MutationContext = ReturnType<typeof observeMutation>;

const assignmentIssueSchema = z.object({
  state: z.enum(['open', 'closed']),
  labels: z.array(z.object({ name: z.string() })),
});

function requireAssignmentAdmission({ settings, before, config, rawIssue, current }: MutationContext) {
  const { state, labels } = assignmentIssueSchema.parse(rawIssue);
  if (state !== 'open') throw new VerbRefusal('Only open tasks may be assigned');
  const names = labels.map(label => label.name);
  if (unknownOwnership(names, settings.issueStateLabels?.['in-progress'].name, current?.assignment?.active)) throw new VerbRefusal(ownershipDiagnosis);
  if (!current?.assignment?.active && activeRoutePresent(config.policy, labels)) {
    throw new VerbRefusal('Active routing marker has no matching local assignment; recover the original store before reassignment');
  }
  const refusal = admissionRefusal(names, config.policy);
  if (refusal) throw new VerbRefusal(refusal);
  if (settings.trustedApprovers) requireIntakeApproval(settings, before, config.policy.taskReadyLabel);
  const fields = taskFieldsDriver(config);
  fields.requireDependencies(fields.readIssue(settings.repository, settings.issue));
  requireImplementerSlot(config, settings);
}

function retryMutation(config: FactoryConfig, actor: Actor, input: z.infer<typeof retryInput>, tool: 'github.update' | 'github.decision', observations: PublicationObservations | undefined, complete: boolean) {
  const context = observeMutation(config, actor, input, observations);
  const previous = context.current?.requests.find(receipt => receipt.id === input.requestId);
  if (!previous?.command || previous.tool !== tool || previous.command.role !== actor.role || storedCommand(context.current!, previous).sessionId !== actor.sessionId) {
    throw new VerbRefusal('No retry receipt for this operation and trusted actor');
  }
  return resumeMutation(context.current!, previous, context, actor, observations, complete);
}

function authorizeOwnershipMutation(config: FactoryConfig, actor: Actor, action: string) {
  if (['assign', 'assign-decision', 'rework'].includes(action)) authorize(config, actor, 'task.assign');
  if (action === 'release') authorize(config, actor, 'task.release');
}

function authorizeRetainedMutation({ config, settings }: MutationContext, actor: Actor, state: BodyState, receipt: BodyState['requests'][number]) {
  const { mutation } = receipt;
  if (!mutation) throw new VerbRefusal('No authorized operation retained for this retry');
  const { action, targetId } = mutation;
  authorizeOwnershipMutation(config, actor, action);
  if (['start', 'checkpoint', 'progress', 'reconcile'].includes(action)) authorize(config, actor, 'work.submit');
  if (action === 'triage') authorize(config, actor, 'task.triage');
  if (!['record', 'link-comment', 'revoke'].includes(action)) return;
  const decision = state.decisions.find(item => item.id === (targetId ?? receipt.id));
  if (!decision) throw new VerbRefusal('No authorized decision retained for this retry');
  authorize(config, actor, decisionPermission(settings, decision.purpose));
}

function resumeMutation(state: BodyState, previous: BodyState['requests'][number], context: MutationContext, actor: Actor, observations: PublicationObservations | undefined, complete: boolean) {
  const { settings, endpoint } = context;
  authorizeRetainedMutation(context, actor, state, previous);
  if (previous.publication) requireCooperativePr(context.config, previous.publication.pr, settings.issue);
  if (previous.publication?.status === 'superseded') {
    retirePublications(settings, settings.issue);
    throw new VerbRefusal(`Publication superseded; re-check current requirements and run i247 task-reconcile${invocationConfigFlag(context.config)} --role <owner-role> --session <assigned-thread> --issue ${settings.issue}`);
  }
  if (previous.mutation?.action === 'assign-decision') requireDecisionAssignment(settings, state, previous.mutation.purpose!);
  return finishMutation(settings, endpoint, previous.id, false, observations, complete);
}

function validateFreshRequirements(current: BodyState | null, input: Update | Decision, before: IssueResponse, settings: ReadinessConfig) {
  if (!current && input.action !== 'assign') throw new VerbRefusal('Active GitHub assignment ownership required');
  if (!current || ['assign', 'release'].includes(input.action)) return;
  const observed = requirements(before.body, settings.taskSections);
  if (input.action === 'reconcile') {
    if (current.requirements.hash === observed.hash) throw new VerbRefusal('Requirements have not changed');
    return;
  }
  if (current.requirements.hash === observed.hash) return;
  if (input.action === 'progress') {
    throw new VerbRefusal(`TASK-IMPL refused: requirements changed (${requirementReference(current.requirements)} → ${requirementReference(observed)})\nRun task-reconcile before submitting.`);
  }
  throw new Error('Current MAIN requirements changed; reconcile first');
}

function createMutationState(context: MutationContext, now: string) {
  const { settings, before, current } = context;
  if (current) return structuredClone(current);
  const state = newTaskState(before.html_url, before.body, now);
  state.requirements = requirements(before.body, settings.taskSections);
  return state;
}

function persistMutation(context: MutationContext, state: BodyState, input: Update | Decision, observations?: PublicationObservations) {
  const { settings, endpoint, before } = context;
  const write = () => writeIssue(endpoint, before, state, settings, observations);
  const exclusive = ['assign', 'assign-decision', 'release', 'rework'].includes(input.action);
  try { return exclusive ? withIssueWriter(settings.repository, settings.issue, write) : write(); } catch (error) {
    rethrowGithubRateLimit(error);
    const failure = publicationError(error);
    failure.message = `Canonical write failed or uncertain: ${failure.message}; inspect and retry the same requestId=${input.requestId}`;
    throw failure;
  }
}

function observeMutationIssue(policy: FactoryConfig['policy'], settings: ReadinessConfig, endpoint: string, observations?: PublicationObservations) {
  const ownedLabels = requireIssueOwnership(policy, settings.repository, settings.issue);
  const snapshot = observations?.issue ?? github(endpoint);
  if (ownedLabels && Object.hasOwn(snapshot as object, 'pull_request')) throw new VerbRefusal('Scoped issue operations require a task issue');
  const rawIssue = ownedLabels ? { ...(snapshot as object), labels: ownedLabels } : snapshot;
  const before = issueResponse.parse(rawIssue);
  return { ownedLabels, rawIssue, before };
}

function requireMutationRoute(action: string, policy: FactoryConfig['policy'], labels: ReturnType<typeof requireIssueOwnership>, issue: number, current: BodyState | null) {
  if (current?.assignment?.active && !['assign', 'release', 'retry'].includes(action)) requireActiveRoute(policy, labels, issue);
}
