import { selectedConfigSource } from '../config/config-source.js';
import { readWorkflow } from '../config/workflow.js';
import { z } from 'zod';
import { authorize, type Actor } from '../config/authorization.js';
import type { FactoryConfig } from '../config/config.js';
import { validateNotesLength } from '../config/decision-notes.js';
import * as decisionPolicy from '../publication/decisions.js';
import * as bodyState from '../publication/github-body.js';
import * as githubObservation from '../pr/pr-observation.js';
import * as publicationState from '../publication/publication-state.js';
import { requireReadyTask } from './task-state.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { intakeRestAuthor, requireIntakeApproval } from './intake-approval.js';

import { positive, type ActiveVerbInput } from './task-verb-input.js';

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
  if (!contract) throw new Error('Project has no GitHub BODY contract');
  const project = config;
  if (input.command === 'review' || input.command === 'decide') validateNotesLength(input.notes, project.policy.decisionNotesCharacters);
  const settings = githubObservation.readinessForIssue({ ...contract, invocationConfigPath: selectedConfigSource(config, 'invocation'), workflow: readWorkflow(config, project), tasks: project.tasks, priorities: project.priorities, root: project.root, policy: project.policy, stalled: project.tasks.stall }, input.issue);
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
  const { labels, state: nativeState, user, ...issue } = taskIssueSchema.parse(githubObservation.github(endpoint));
  if (issue.number !== input.issue) throw new Error('GitHub returned another issue');
  if (input.command === 'task-assign' && !Object.values(policies).some(p => p.roles.includes(input.targetRole))) {
    requireReadyTask(labels.map(label => label.name), settings.policy);
    requireIntakeApproval(config.githubReadiness!, issue, user);
  }
  const state = bodyState.readBodyState(issue.body, issue.html_url, settings.taskSections);
  const candidateFacts = decision && 'pr' in input ? githubObservation.observePr(settings, input.pr, issue) : undefined;
  publicationState.supersedePublications(settings, state, candidateFacts ? number => number === candidateFacts.pull.number ? candidateFacts.pull : githubObservation.observePull(settings, number) : undefined, issue.body);
  return { config, actor, input, decision, coordinator, settings, policies, purpose, policy, endpoint, labels, nativeState, issue, authorId: user, state, candidateFacts };
}

export type VerbContext = ReturnType<typeof observeVerb>;

const taskIssueSchema = z.object({ number: positive, state: z.string().optional(), body: z.string(), html_url: z.url(), labels: z.array(z.object({ name: z.string() })), user: intakeRestAuthor });
