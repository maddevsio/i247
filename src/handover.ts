import { z } from 'zod';
import type { FactoryConfig } from './config.js';
import { github, githubPages } from './pr-observation.js';
import { projectTaskStatus } from './task-status.js';
import { operatingRules } from './operating-rules.js';

/** Rebuild the inventory from recorded facts, without private conversational state. */
export function handover(config: FactoryConfig, projectId: string, role: string, session: string) {
  if (role !== config.topology.coordinator || !session.trim()) throw new Error('handover requires the configured coordinator and session');
  const project = Object.hasOwn(config.projects, projectId) ? config.projects[projectId] : undefined;
  if (!project?.githubReadiness) throw new Error('handover requires project GitHub readiness');
  const readiness = { ...project.githubReadiness, root: project.root };
  const issues = githubPages(`repos/${readiness.repository}/issues?state=open`, z.object({ number: z.number().int().positive(), pull_request: z.unknown().optional() }));
  const tasks = issues.filter(issue => issue.pull_request === undefined).map(issue => {
    const status = projectTaskStatus(readiness, issue.number);
    const reference = status.progress?.refs.find(ref => ref.startsWith(`https://github.com/${readiness.repository}/pull/`));
    const number = reference ? Number(reference.split('/').at(-1)) : null;
    const candidate = number ? z.object({ number: z.number().int().positive(), head: z.object({ sha: z.string().regex(/^[a-f0-9]{40}$/) }) }).parse(github(`repos/${readiness.repository}/pulls/${number}`)) : null;
    return { ...status, candidate, pendingPublications: status.publication.filter(publication => publication.status === 'pending') };
  });
  return { kind: 'handover', project: projectId, tasks, operatingRules: operatingRules(project, role),
    next: 'Use recorded task next actions. Record decisions and relevant facts through supported commands or comments; private memory is not a factory rule source.' };
}

export function renderHandover(result: ReturnType<typeof handover>): string {
  return [`handover · ${result.project}`, ...result.tasks.map(task =>
    `#${task.issue} ${task.phase}; owner: ${task.owner}; thread: ${task.thread}; PR/head: ${task.candidate ? `#${task.candidate.number}/${task.candidate.head.sha}` : 'unknown'}; pending publications: ${JSON.stringify(task.pendingPublications)}; next: ${task.next}`),
  ...result.operatingRules.map(rule => `${rule.id} [${rule.state}]: ${rule.text} (${rule.guidance})`), `next: ${result.next}`, ''].join('\n');
}
