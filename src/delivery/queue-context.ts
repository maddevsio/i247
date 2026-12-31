import { issueInCooperativeScope, requireIssueOwnership } from '../task/cooperative-ownership.js';
import { selectedConfigSource } from '../config/source.js';
import { taskFieldsDriver } from '../task-fields/driver.js';
import { z } from 'zod';
import { throttleQueueLimit } from '../throttle/runtime.js';
import { authorize, type Actor } from '../config/authorization.js';
import type { FactoryConfig } from '../config/config.js';
import { deliveryExecution } from '../config/delivery-config.js';
import type { ProjectReadiness } from '../config/readiness.js';
import { github, githubPages } from '../pr/observation.js';
import { requireGithubIdentity } from '../github/response-identity.js';
import { VerbRefusal } from '../model/verb-refusal.js';

const positive = z.int().positive();
const issueSchema = z.object({ number: positive, body: z.string(), html_url: z.url(), state: z.string().default('open'), labels: z.array(z.object({ name: z.string() })), pull_request: z.unknown().optional() });

export function queueContext(config: FactoryConfig, projectId: string, actor: Actor, max?: number, selectedIssues?: readonly number[]) {
  authorize(config, actor, 'github.update');
  authorize(config, actor, 'delivery.execute');
  const project = (config.id === projectId) ? config : undefined;
  if (!project?.githubReadiness) throw new VerbRefusal('deliver-queue requires project GitHub readiness');
  const execution = deliveryExecution(project.delivery);
  const effective: FactoryConfig = execution.batchMax === execution.configuredMax
    ? project
    : { ...project, delivery: { ...project.delivery, batch: { ...project.delivery.batch, max: execution.batchMax } } };
  const limit = throttleQueueLimit(config, projectId, max === undefined ? Infinity : positive.parse(max));
  const settings = { ...effective.githubReadiness, installation: config, invocationConfigPath: selectedConfigSource(config, 'invocation'), tasks: effective.tasks, priorities: effective.priorities, root: effective.root, policy: effective.policy } as ProjectReadiness & { delivery: NonNullable<ProjectReadiness['delivery']> };
  const root = `repos/${settings.repository}`;
  const issues = selectedIssues
    ? selectedIssues.map(number => { requireIssueOwnership(effective.policy, settings.repository, number); return observeSelectedIssue(root, number); })
    : githubPages(`${root}/issues?state=open`, issueSchema).filter(issue => !effective.policy.labelPrefix || (issue.pull_request === undefined && issueInCooperativeScope(effective.policy, settings.repository, issue.number)));
  const native = new Map(taskFieldsDriver(effective).observePriorityPolicies(effective).map(issue => [issue.number, issue]));
  return { config, projectId, actor, project: effective, limit, settings, root, issues, native, explicitScope: selectedIssues !== undefined };
}
export type QueueContext = ReturnType<typeof queueContext>;


function observeSelectedIssue(root: string, number: number) {
  const id = positive.parse(number);
  const issue = issueSchema.parse(github(`${root}/issues/${id}`));
  requireGithubIdentity('queue issue number', issue.number, id);
  return issue;
}
