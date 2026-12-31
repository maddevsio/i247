import { issueInCooperativeScope } from '../task/cooperative-ownership.js';
import { githubNumberSchema } from '../model/github-number.js';
import { invocationConfigFlag } from '../config/source.js';
import { stateContext } from '../config/state/context.js';
import { z } from 'zod';
import type { FactoryConfig } from '../config/config.js';
import { githubPages } from '../pr/observation.js';
import { taskCandidate } from '../task/candidate.js';
import { readinessForIssue } from '../pr/observation.js';
import { projectTaskStatus } from '../task/status.js';
import { operatingRules } from './operating-rules.js';

/** Rebuild the inventory from recorded facts, without private conversational state. */
const inventoryIssueSchema = z.object({ number: githubNumberSchema, pull_request: z.unknown().optional() });

export function handover(config: FactoryConfig, projectId: string, role: string, session: string, inventory = false) {
  if (!Object.hasOwn(config.roles, role) || !session.trim()) throw new Error('handover requires a configured role and session');
  const project = (config.id === projectId) ? config : undefined;
  if (!project) throw new Error('handover project identity mismatch');
  if (inventory && !project.githubReadiness) throw new Error('handover task inventory requires project GitHub readiness');
  const readiness = { ...project.githubReadiness, installation: config, root: project.root, policy: project.policy };
  const issues = inventory ? githubPages(`repos/${project.githubReadiness!.repository}/issues?state=open`, inventoryIssueSchema) : [];
  const tasks = issues.filter(issue => issue.pull_request === undefined && issueInCooperativeScope(project.policy, project.githubReadiness!.repository, issue.number)).map(issue => {
    const status = taskCandidate(readinessForIssue({ ...readiness, ...project.githubReadiness! }, issue.number), projectTaskStatus({ ...readiness, ...project.githubReadiness! }, issue.number), config);
    return { ...status, candidate: status.pull, pendingPublications: status.publication.filter(publication => publication.status === 'pending') };
  });
  return { kind: 'handover', project: projectId, installationState: stateContext(project), tasks, operatingRules: operatingRules(project, role),
    next: `Task inventory: i247 board${invocationConfigFlag(config)}. Use handover read --inventory for full task details.` };
}

export function renderHandover(result: ReturnType<typeof handover>): string {
  return [`handover · ${result.project}`, `installation state: ${JSON.stringify(result.installationState)}`, ...result.tasks.map(task =>
    `#${task.issue} ${task.phase}; summary: ${task.summary}; owner: ${task.owner}; thread: ${task.thread}; PR/head: ${task.candidate ? `#${task.candidate.number}/${task.candidate.head.sha}` : 'unknown'}; pending publications: ${JSON.stringify(task.pendingPublications)}; next: ${task.next}`),
  ...result.operatingRules.map(rule => `${rule.id} [${rule.state}]: ${rule.text} (${rule.guidance})`), `next: ${result.next}`, ''].join('\n');
}
