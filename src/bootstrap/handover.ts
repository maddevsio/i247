import { z } from 'zod';
import type { FactoryConfig } from '../config/config.js';
import { githubPages } from '../pr/pr-observation.js';
import { taskCandidate } from '../task/task-candidate.js';
import { readinessForIssue } from '../pr/pr-observation.js';
import { projectTaskStatus } from '../task/task-status.js';
import { operatingRules } from '../config/operating-rules.js';

/** Rebuild the inventory from recorded facts, without private conversational state. */
export function handover(config: FactoryConfig, projectId: string, role: string, session: string) {
  if (!Object.hasOwn(config.roles, role) || !session.trim()) throw new Error('handover requires a configured role and session');
  const project = Object.hasOwn(config.projects, projectId) ? config.projects[projectId] : undefined;
  if (!project?.githubReadiness) throw new Error('handover requires project GitHub readiness');
  const readiness = { ...project.githubReadiness, root: project.root, policy: project.policy };
  const issues = githubPages(`repos/${readiness.repository}/issues?state=open`, z.object({ number: z.number().int().positive(), pull_request: z.unknown().optional() }));
  const tasks = issues.filter(issue => issue.pull_request === undefined && issue.number !== project.handover?.issue).map(issue => {
    const status = taskCandidate(readinessForIssue(readiness, issue.number), projectTaskStatus(readiness, issue.number), config);
    return { ...status, candidate: status.pull, pendingPublications: status.publication.filter(publication => publication.status === 'pending') };
  });
  return { kind: 'handover', project: projectId, tasks, operatingRules: operatingRules(project, role),
    next: 'Use recorded task next actions. Record decisions and relevant facts through supported commands or comments; private memory is not a factory rule source.' };
}

export function renderHandover(result: ReturnType<typeof handover>): string {
  return [`handover · ${result.project}`, ...result.tasks.map(task =>
    `#${task.issue} ${task.phase}; summary: ${task.summary}; owner: ${task.owner}; thread: ${task.thread}; PR/head: ${task.candidate ? `#${task.candidate.number}/${task.candidate.head.sha}` : 'unknown'}; pending publications: ${JSON.stringify(task.pendingPublications)}; next: ${task.next}`),
  ...result.operatingRules.map(rule => `${rule.id} [${rule.state}]: ${rule.text} (${rule.guidance})`), `next: ${result.next}`, ''].join('\n');
}
