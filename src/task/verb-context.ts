import { requireCooperativePr } from '../pr/cooperative-pr.js';
import { requireActiveRoute, requireIssueOwnership } from './cooperative-ownership.js';
import type { BodyState } from '../publication/github-body.js';
import { issueProtocolState } from '../publication/github-issue-records.js';
import { selectedConfigSource } from '../config/source.js';
import { readWorkflow } from '../config/workflow.js';
import { z } from 'zod';
import { authorize, type Actor } from '../config/authorization.js';
import type { FactoryConfig } from '../config/config.js';
import { validateNotesLength } from '../config/decision-notes.js';
import * as decisionPolicy from '../publication/decisions.js';
import * as githubObservation from '../pr/observation.js';
import * as publicationState from '../publication/state.js';
import { admissionRefusal } from './state.js';
import { VerbRefusal } from '../model/verb-refusal.js';

import { positive, type ActiveVerbInput } from './verb-input.js';

function authorizeVerb(config: FactoryConfig, actor: Actor, input: ActiveVerbInput) {
  const decision = (input.command === 'review' || input.command === 'decide');
  authorize(config, actor, decision ? 'github.decision' : 'github.update');
  if (input.command === 'task-triage') authorize(config, actor, 'task.triage');
  const coordinator = ['task-triage', 'task-assign', 'task-release', 'deliver', 'task-ready'].includes(input.command);
  if (input.command === 'task-assign') authorize(config, actor, 'task.assign');
  if (input.command === 'task-release') authorize(config, actor, 'task.release');
  if (input.command === 'task-ready') authorize(config, actor, 'task.ready');
  if (input.command === 'deliver') authorize(config, actor, 'delivery.execute');
  if (input.command === 'task-start' || input.command === 'task-impl') authorize(config, actor, 'work.submit');
  return { decision, coordinator };
}

function verbProject(config: FactoryConfig, actor: Actor, input: ActiveVerbInput) {
  const contract = (config.id === input.projectId) ? config.githubReadiness : undefined;
  if (!contract) throw new Error('Project has no GitHub readiness contract');
  const project = config;
  if (input.command === 'review' || input.command === 'decide') validateNotesLength(input.notes, project.policy.decisionNotesCharacters);
  const settings = githubObservation.readinessForIssue({ ...contract, installation: config, invocationConfigPath: selectedConfigSource(config, 'invocation'), workflow: readWorkflow(config, project), tasks: project.tasks, priorities: project.priorities, root: project.root, policy: project.policy, stalled: project.tasks.stall }, input.issue);
  const policies = decisionPolicy.decisionsFor(settings);
  const purposes = Object.keys(policies).filter(p => policies[p].roles.includes(actor.role));
  const decisionPurpose = input.command === 'decide' ? input.purpose : undefined;
  const selected = input.command === 'review' ? 'review' : decisionPurpose;
  if (input.command === 'decide' && !selected && purposes.length > 1) throw new VerbRefusal('Role serves several decision purposes; select --purpose');
  const purpose = selected ? purposes.find(p => p === selected) : purposes[0];
  const policy = purpose ? policies[purpose] : undefined;
  return { settings, policies, purpose, policy };
}

export function observeVerb(config: FactoryConfig, actor: Actor, input: ActiveVerbInput) {
  const { decision, coordinator } = authorizeVerb(config, actor, input);
  const { settings, policies, purpose, policy } = verbProject(config, actor, input);
  const endpoint = `repos/${settings.repository}/issues/${input.issue}`;
  const { ownedLabels, labels, nativeState, issue } = observeVerbIssue(config, settings.repository, input.issue, endpoint);
  if (input.command === 'task-assign' && !Object.values(policies).some(p => p.roles.includes(input.targetRole))) {
    const refusal = admissionRefusal(labels.map(l => l.name), settings.policy);
    if (refusal) throw new VerbRefusal(refusal);
  }
  const state = issueProtocolState(settings, issue);
  const completedDelivery = Boolean(ownedLabels) && closedDelivery(input, nativeState, state);
  if (!completedDelivery && state?.assignment?.active && !['task-assign', 'task-release'].includes(input.command)) requireActiveRoute(config.policy, ownedLabels, input.issue);
  if ('pr' in input) requireCooperativePr(config, input.pr, input.issue);
  const candidateFacts = decision && 'pr' in input ? githubObservation.observePr(settings, input.pr, issue) : undefined;
  if (!completedDelivery) reconcileVerbPublications(settings, state, issue.body, candidateFacts);
  return { config, actor, input, decision, coordinator, settings, policies, purpose, policy, endpoint, labels, nativeState, issue, state, candidateFacts, completedDelivery };
}

function closedDelivery(input: ActiveVerbInput, nativeState: string | undefined, state: BodyState | null) {
  return input.command === 'deliver' && nativeState === 'closed' && state?.delivery?.pr === input.pr;
}

function reconcileVerbPublications(settings: githubObservation.ReadinessConfig, state: BodyState | null, body: string, facts?: githubObservation.PrObservation) {
  const candidate = facts ? (number: number) => number === facts.pull.number ? facts.pull : githubObservation.observePull(settings, number) : undefined;
  publicationState.supersedePublications(settings, state, candidate, body);
}

function observeVerbIssue(config: FactoryConfig, repository: string, number: number, endpoint: string) {
  const ownedLabels = requireIssueOwnership(config.policy, repository, number);
  const { labels: snapshotLabels, state: nativeState, pull_request: pullRequest, ...issue } = taskIssueSchema.parse(githubObservation.github(endpoint));
  if (issue.number !== number || config.policy.labelPrefix && pullRequest !== undefined) throw new VerbRefusal('GitHub returned another issue or a pull request');
  const labels = ownedLabels ?? snapshotLabels;
  return { ownedLabels, labels, nativeState, issue };
}

export type VerbContext = ReturnType<typeof observeVerb>;

const taskIssueSchema = z.object({ number: positive, state: z.string().optional(), pull_request: z.unknown().optional(), body: z.string(), html_url: z.url(), labels: z.array(z.object({ name: z.string() })) });
