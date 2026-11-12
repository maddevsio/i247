import { taskLabelEqual } from './policy.js';
import { createHash } from 'node:crypto';
import { z } from 'zod';

import type { FactoryConfig } from './config.js';
import { findingsProjection } from './findings-projection.js';
import { prIntegration } from './pr-integration.js';
import { githubPages, observePull as readPull, pullSchema, readinessForIssue } from './pr-observation.js';
import { observeCi, prStatus } from './pr-status.js';
import { supersedePublications } from './publication-state.js';
import { dependencyFacts } from './task-dependencies.js';
import { issueSchema, taskFromIssue } from './task-observation.js';
import { taskPriority, rankedPriorities, deliveryBlocker } from './task-priority.js';
import { projectTaskFacts } from './task-status.js';

/** One bounded issue list and PR list plus one detail per linked PR; CI is shared for each candidate head. No writes. */
export function projectBoard(config: FactoryConfig, projectId: string, now = Date.now()) {
  const project = Object.hasOwn(config.projects, projectId) ? config.projects[projectId] : undefined;
  if (!project?.githubReadiness) throw new Error('Project has no configured GitHub readiness contract');
  const settings = { ...project.githubReadiness, policy: project.policy };
  const root = `repos/${settings.repository}`;
  const isReady = (task: { labels: string[] }) => task.labels.some(name => taskLabelEqual(name, project.policy.taskReadyLabel));
  const issues = githubPages(`${root}/issues?state=all`, issueSchema.extend({ pull_request: z.object({}).optional() })).filter(issue => !issue.pull_request);
  const pulls = githubPages(`${root}/pulls?state=open`, pullSchema.extend({ merged: z.boolean().default(false) }));
  const states = new Map(issues.map(issue => [issue.number, issue.state]));
  const detailByPr = new Map<number, ReturnType<typeof readPull>>();
  const ciByHead = new Map<string, ReturnType<typeof observeCi>>();
  const tasks = issues.filter(issue => issue.state === 'open' && !issue.labels.some(label => label.name === 'finding')).sort((a, b) => a.number - b.number).map(issue => {
    const contract = readinessForIssue(settings, issue.number);
    const observation = taskFromIssue(issue);
    const observePull = (number: number) => pulls.find(pull => pull.number === number) ?? null;
    supersedePublications(contract, observation.metadata, observePull, issue.body ?? '');
    const task = projectTaskFacts(contract, observation, dependencyFacts(settings.repository, issue.body ?? '', number => states.get(number) ?? 'unknown'), now, observePull);
    const candidates = pulls.filter(pull => task.progress?.refs.includes(pull.html_url)
      || new RegExp(`\\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\\s+(?:https://github\\.com/${settings.repository}/issues/|#)${issue.number}\\b`, 'i').test(pull.body ?? ''));
    const listed = candidates.length === 1 ? candidates[0] : null;
    if (listed && !detailByPr.has(listed.number)) detailByPr.set(listed.number, readPull(contract, listed.number));
    const pull = listed ? detailByPr.get(listed.number)! : null;
    const integration = pull ? prIntegration(pull, null, task.owner) : null;
    let readiness: ReturnType<typeof prStatus> | null = null;
    if (pull) {
      const facts = { pull, behind: null, checks: [], reviews: [], metadata: task.requirementsCurrent ? observation.metadata : null,
        issueBodyHash: createHash('sha256').update(issue.body ?? '').digest('hex') };
      if (!ciByHead.has(pull.head.sha)) ciByHead.set(pull.head.sha, observeCi(contract, facts));
      readiness = prStatus(contract, facts, ciByHead.get(pull.head.sha));
    }
    const marks = Object.fromEntries(contract.outcomes.map(outcome => [outcome.id, readiness?.rows.find(row => row.id === outcome.id)?.verdict ?? 'unknown']));
    const passed = (source: string) => contract.outcomes.filter(row => row.source === source && readiness!.rows.find(mark => mark.id === row.id)!.requiredForDelivery).every(row => marks[row.id] === 'passed');
    let actor = task.owner;
    let next = task.execution?.next ?? task.next;
    let actionable = false;
    if (['invalid_factory_task', 'state_label_blocks_assignment'].includes(task.advisory.admission.reason)) {
      actor = 'coordinator'; next = task.advisory.admission.next;
    } else if (!task.dependencies.complete || task.dependencies.items.some(item => !item.satisfied)) {
      actor = 'coordinator'; next = 'Wait for dependencies; inspect task-status';
    } else if (candidates.length > 1) {
      actor = 'coordinator'; next = 'Reconcile multiple candidate PRs';
    } else if (!task.assignment?.active) {
      actor = 'coordinator'; next = 'Verify admission and assign implementer'; actionable = isReady(task);
    } else if (!task.requirementsCurrent || task.publication.some(item => item.status === 'pending')) {
      next = task.next; actionable = true;
    } else if (readiness) {
      actionable = true;
      if (integration) { actor = integration.owner; next = `${integration.criterion}: ${integration.next}`; }
      else if (!passed('result')) next = passed('ci') ? 'Publish task-result (CI green)' : 'Complete candidate and publish task-result after CI';
      else if (!passed('ci')) { actor = 'implementer'; next = 'Inspect current-head CI'; }
      else if (!passed('review')) { actor = 'coordinator'; next = 'Obtain independent review'; }
      else if (!passed('decision')) { actor = 'coordinator'; next = 'Obtain independent acceptance'; }
      else { actor = 'coordinator'; next = pull!.draft ? 'Resolve draft PR before guarded deliver' : 'Run guarded deliver'; }
    }
    const gate = pull ? deliveryBlocker(project.priorities, task.labels, issues) : null;
    if (gate) {
      readiness!.wait = gate;
      readiness!.next = gate;
      readiness!.readiness = '⏳ incomplete — priority delivery gate';
      readiness!.blockers.unshift({ criterion: 'Priority delivery gate', owner: 'coordinator', next: gate });
      next = gate + '; implementation, review and acceptance may continue';
    }
    return { issue: task.issue, title: task.title, priority: taskPriority(project.priorities, task.labels), labels: task.labels, owner: task.owner, phase: task.phase, startedAt: task.execution?.startedAt ?? null,
      pr: pull ? { number: pull.number, url: pull.html_url, head: pull.head.sha } : null, marks, next: { actor, action: next }, actionable,
      dependencies: task.dependencies, readiness, source: task.source };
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
