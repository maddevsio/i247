import { observePriorityPolicies } from './native-policy.js';
import { z } from 'zod';
import { throttleQueueLimit } from './throttle-runtime.js';
import { authorize, type Actor } from './authorization.js';
import type { FactoryConfig } from './config.js';
import { githubPages } from './pr-observation.js';
import { VerbRefusal } from './verb-refusal.js';

const positive = z.number().int().positive().safe();
const issueSchema = z.object({ number: positive, body: z.string(), html_url: z.url(), state: z.string().default('open'), labels: z.array(z.object({ name: z.string() })), pull_request: z.unknown().optional() });

export function queueContext(config: FactoryConfig, projectId: string, actor: Actor, max?: number) {
  authorize(config, actor, 'github.update');
  if (actor.role !== config.topology.coordinator) throw new VerbRefusal('deliver-queue requires the configured coordinator');
  const project = Object.hasOwn(config.projects, projectId) ? config.projects[projectId] : undefined;
  if (!project?.githubReadiness) throw new VerbRefusal('deliver-queue requires project GitHub readiness');
  const limit = throttleQueueLimit(config, projectId, max === undefined ? Infinity : positive.parse(max));
  const settings = { ...project.githubReadiness, root: project.root, policy: project.policy };
  const root = `repos/${settings.repository}`;
  const issues = githubPages(`${root}/issues?state=open`, issueSchema);
  const native = new Map(observePriorityPolicies(project).map(issue => [issue.number, issue]));
  return { config, projectId, actor, project, limit, settings, root, issues, native };
}
export type QueueContext = ReturnType<typeof queueContext>;

