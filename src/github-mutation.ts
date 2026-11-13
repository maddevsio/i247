import { sha } from './github-update-input.js';
import { z } from 'zod';
import { agentAlias, assignmentAlias } from './agent-alias.js';
import { authorize, type Actor } from './authorization.js';
import { commandReceipt } from './command-receipt.js';
import type { FactoryConfig } from './config.js';
import * as decisionNotes from './decision-notes.js';
import { initialState } from './github-body-migration.js';
import { writeIssue } from './github-body-write.js';
import { readBodyState, refusePendingPublication, type BodyState } from './github-body.js';
import { requireDecisionAssignment } from './github-decision-assignment.js';
import { rethrowGithubRateLimit } from './github-process.js';
import { finishMutation, publicationError } from './github-publication.js';
import { digest, refreshRequirements, requirements } from './github-requirements.js';
import type { Decision, IssueResponse, Update } from './github-update-input.js';
import { issueResponse, retryInput } from './github-update-input.js';
import { github, observePull, readinessForIssue, verifyBodyWriter, type ReadinessConfig } from './pr-observation.js';
import type { PublicationObservations } from './pr-status.js';
import { retirePublications, supersedePublications } from './publication-state.js';
import { VerbRefusal } from './verb-refusal.js';

function retainedOperation(config: FactoryConfig, input: z.infer<typeof retryInput>, tool: 'github.update' | 'github.decision'): unknown {
  const settings = config.projects[input.projectId]?.githubReadiness;
  if (!settings) throw new Error('Project has no GitHub BODY contract');
  const issue = issueResponse.parse(github(`repos/${settings.repository}/issues/${input.issue}`));
  const state = readBodyState(issue.body, issue.html_url);
  const receipt = state?.requests.find(r => r.id === input.requestId);
  if (!receipt?.operation || receipt.tool !== tool) throw new Error('Unknown/legacy retry receipt; provide the original request without inventing a new ID');
  const original = JSON.parse(receipt.operation);
  if (original.action === 'retry') throw new Error('Invalid recursive retry receipt');
  if (original.projectId === 'sample' && input.projectId === 'i247') original.projectId = input.projectId;
  return original;
}

export function runMutation<T extends Update | Decision>(config: FactoryConfig, actor: Actor, raw: unknown,
  tool: 'github.update' | 'github.decision', schema: z.ZodType<T | z.infer<typeof retryInput>>,
  operation: (input: T, state: BodyState, settings: ReadinessConfig, now: string) => void, clock: () => Date = () => new Date(), observations?: PublicationObservations, complete = true): unknown {
  authorize(config, actor, tool);
  const input = schema.parse(raw);
  if (input.action === 'retry') return runMutation(config, actor, retainedOperation(config, input, tool), tool, schema, operation, clock, observations, complete);
  return mutate(config, actor, input, (state, settings, now) => operation(input as T, state, settings, now), clock, observations, complete);
}

function mutate(config: FactoryConfig, actor: Actor, input: Update | Decision, operation: (state: BodyState, settings: ReadinessConfig, now: string) => void, clock: () => Date, observations?: PublicationObservations, complete = true) {
  const context = observeMutation(config, actor, input, observations);
  const { settings, endpoint, before, current } = context;
  const hash = digest({ actor, input });
  const previous = current?.requests.find(r => r.id === input.requestId);
  if (previous) {
    const retainedHash = input.projectId === 'i247' && previous.operation && JSON.parse(previous.operation).projectId === 'sample'
      ? digest({ actor, input: { ...input, projectId: 'sample' } }) : hash;
    return resumeMutation(input, current!, previous, retainedHash, context, observations, complete);
  }
  if ((current?.version ?? 0) !== input.expectedVersion) throw new Error('Stale BODY version; reconcile before explicit retry');
  const now = clock().toISOString();
  validateFreshRequirements(current, input, before);
  const state = createMutationState(config, actor, input, context, now);
  operation(state, settings, now);
  if (input.action === 'assign') refreshRequirements(state, before.body);
  state.version = (current?.version ?? 0) + 1;  state.updatedAt = now;
  const publication = mutationPublication(input, state, settings);
  state.requests.push(mutationReceipt(input, actor, state, hash, publication, now));
  const readback = persistMutation(context, state, input, observations);
  return finishMutation(settings, endpoint, input.requestId, true, observations, complete, readback);
}

function observeMutation(config: FactoryConfig, actor: Actor, input: Update | Decision, observations?: PublicationObservations) {
  const project = Object.hasOwn(config.projects, input.projectId) ? config.projects[input.projectId] : undefined;
  if (!project?.githubReadiness) throw new Error('Project has no GitHub BODY contract');
  const settings = readinessForIssue({ ...project.githubReadiness, root: project.root, policy: project.policy }, input.issue);
  if (input.action === 'record') decisionNotes.validateNotesLength(input.reason, project.policy.decisionNotesCharacters);
  if (!observations?.writerVerified) verifyBodyWriter(settings);
  if (observations) observations.writerVerified = true;
  const endpoint = `repos/${settings.repository}/issues/${input.issue}`;
  const before = observations?.issue ?? issueResponse.parse(github(endpoint));
  if (before.number !== input.issue) throw new Error('GitHub returned another issue');
  const current = readBodyState(before.body, before.html_url);
  supersedePublications(settings, current, observations?.candidate ? number => number === observations.candidate!.pull.number ? observations.candidate!.pull : observePull(settings, number) : undefined, before.body);
  refusePendingPublication(current, input.requestId, actor);
  return { settings, endpoint, before, current };
}

type MutationContext = ReturnType<typeof observeMutation>;
function resumeMutation(input: Update | Decision, state: BodyState, previous: BodyState['requests'][number], hash: string, context: MutationContext, observations: PublicationObservations | undefined, complete: boolean) {
  const { settings, endpoint, before } = context;
  if (previous.publication?.status === 'superseded') {
    retirePublications(settings, input.issue);
    throw new VerbRefusal(`Publication superseded; re-check current requirements and run i247 task-reconcile --project ${input.projectId} --role <owner-role> --session <assigned-thread> --issue ${input.issue}`);
  }
  if (previous.digest !== hash) throw new Error('Request ID already has a different actor or payload');
  if (input.action === 'assign-decision') requireDecisionAssignment(settings, state, input.purpose);
  const tool = ['record', 'revoke', 'link-comment'].includes(input.action) ? 'github.decision' : 'github.update';
  const upgrade = previous.operation === undefined;
  if (upgrade) {
    previous.operation = JSON.stringify(input); previous.tool = tool; state.version++;
    writeIssue(endpoint, before, state, settings, observations);
  }
  return finishMutation(settings, endpoint, input.requestId, upgrade, observations, complete);
}

function validateFreshRequirements(current: BodyState | null, input: Update | Decision, before: IssueResponse) {
  if (!current && input.action !== 'reconcile' && input.action !== 'assign' && input.action !== 'release') throw new Error('Reconcile/migrate BODY before ordinary updates');
  if (current && input.action !== 'reconcile' && input.action !== 'assign' && input.action !== 'release' && current.requirements.hash !== requirements(before.body).hash) throw new Error('Current MAIN requirements changed; reconcile first');
}

function createMutationState(config: FactoryConfig, actor: Actor, input: Update | Decision, context: MutationContext, now: string) {
  const { settings, before, current } = context;
  return current ? structuredClone(current) : initialState(settings, actor, input.issue, before.body, before.html_url, now, input.action === 'assign' && actor.role === config.topology.coordinator, input.action === 'release' && actor.role === config.topology.coordinator);
}

function mutationPublication(input: Update | Decision, state: BodyState, settings: ReadinessConfig): BodyState['requests'][number]['publication'] {
  let publication: BodyState['requests'][number]['publication'] = null;
  if (input.action === 'record' || input.action === 'progress') publication = { pr: input.pr, sha: input.action === 'record' ? input.sha : input.progress.sha, workCycle: input.workCycle, status: 'pending', error: null };
  if (input.action === 'link-comment') {
    const decision = state.decisions.find(d => d.id === input.decisionId)!;
    publication = { pr: decision.pr, sha: decision.sha, workCycle: decision.workCycle, status: 'pending', error: null };
  }
  if (input.action === 'revoke' || input.action === 'rework') {
    const pr = input.action === 'revoke' ? state.decisions.find(d => d.id === input.decisionId)!.pr : input.pr;
    const head = z.object({ head: z.object({ sha }) }).parse(github(`repos/${settings.repository}/pulls/${pr}`));
    publication = { pr, sha: head.head.sha, workCycle: state.assignment!.workCycle, status: 'pending', error: null };
  }  return publication;
}

function mutationReceipt(input: Update | Decision, actor: Actor, state: BodyState, hash: string, publication: BodyState['requests'][number]['publication'], now: string): BodyState['requests'][number] {
  const verb = input.action === 'record' ? input.purpose === 'review' ? 'review' : 'decide' : ({ progress: 'task-result', start: 'task-start', assign: 'task-assign', 'assign-decision': 'task-assign', release: 'task-release' } as Record<string, string>)[input.action] ?? 'task-update';
  const owner = [state.assignment, ...state.decisionAssignments].find(assigned => assigned?.role === actor.role && assigned.sessionId === actor.sessionId);
  const command = commandReceipt(actor, { verb, issue: input.issue, pr: publication?.pr ?? null, head: publication?.sha ?? null,
    alias: owner ? assignmentAlias(input.issue, owner) : agentAlias(actor.role, input.issue, state.assignment!.workCycle),
    recovery: `Repeat the original ${verb} command with requestId=${input.requestId}` }, input, now).command;
  return { id: input.requestId, digest: hash, publication, command, operation: JSON.stringify(input), tool: ['record', 'revoke', 'link-comment'].includes(input.action) ? 'github.decision' : 'github.update' };
}

function persistMutation(context: MutationContext, state: BodyState, input: Update | Decision, observations?: PublicationObservations) {
  const { settings, endpoint, before } = context;
  try { return writeIssue(endpoint, before, state, settings, observations); } catch (error) {
    rethrowGithubRateLimit(error);
    const failure = publicationError(error);
    failure.message = `Canonical write failed or uncertain: ${failure.message}; inspect and retry the same requestId=${input.requestId}`;
    throw failure;
  }
}
