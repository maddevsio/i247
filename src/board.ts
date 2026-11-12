import { z } from 'zod';
import { boardRow } from './board-row.js';

import type { FactoryConfig } from './config.js';
import { findingsProjection } from './findings-projection.js';
import { githubPages, pullSchema, observePull as readPull } from './pr-observation.js';
import { observeCi } from './pr-status.js';
import { issueSchema } from './task-observation.js';
import { rankedPriorities } from './task-priority.js';

/** One bounded issue list and PR list plus one detail per linked PR; CI is shared for each candidate head. No writes. */
export function projectBoard(config: FactoryConfig, projectId: string, now = Date.now()) {
  const project = Object.hasOwn(config.projects, projectId) ? config.projects[projectId] : undefined;
  if (!project?.githubReadiness) throw new Error('Project has no configured GitHub readiness contract');
  const settings = { ...project.githubReadiness, policy: project.policy };
  const root = `repos/${settings.repository}`;
  const issues = githubPages(`${root}/issues?state=all`, issueSchema.extend({ pull_request: z.object({}).optional() })).filter(issue => !issue.pull_request);
  const pulls = githubPages(`${root}/pulls?state=open`, pullSchema.extend({ merged: z.boolean().default(false) }));
  const states = new Map(issues.map(issue => [issue.number, issue.state]));
  const detailByPr = new Map<number, ReturnType<typeof readPull>>();
  const ciByHead = new Map<string, ReturnType<typeof observeCi>>();
  const tasks = issues.filter(issue => issue.state === 'open' && !issue.labels.some(label => label.name === 'finding')).sort((a, b) => a.number - b.number).map(issue => {
    return boardRow(issue, { project, settings, issues, pulls, states, detailByPr, ciByHead, now });
  });
  const priorities = rankedPriorities(project.priorities).map(priority => priority.name);
  const rank = (task: typeof tasks[number]) => {
    const index = priorities.indexOf(task.priority);
    return index < 0 ? priorities.length : index;
  };
  const blocked = (task: typeof tasks[number]) => !task.dependencies.complete || task.dependencies.items.some(item => !item.satisfied);
  const ordered = tasks.sort((a, b) => rank(a) - rank(b) || Number(blocked(a)) - Number(blocked(b)) || a.issue - b.issue);
  return { version: 1, kind: 'board', project: projectId, repository: settings.repository, tasks: ordered, findings: findingsProjection(now, issues),
    actionable: ordered.filter(task => task.actionable).map(task => ({ issue: task.issue, ...task.next })) };
}
