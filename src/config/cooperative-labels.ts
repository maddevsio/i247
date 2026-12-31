import type { Policy } from './policy.js';
import { configProblem } from './diagnostics.js';

const maximumGithubLabelLength = 50;

export const managedRoutingLabel = 'i247-managed';
export const activeRoutingLabel = 'i247-active';
export const analysisLabel = 'needs-analysis';
export const legacyFindingLabel = 'finding';

export function scopedLabel(prefix: string | undefined, logicalName: string) {
  return prefix ? prefix + logicalName : logicalName;
}

function validateScopedLabels(prefix: string, logicalNames: readonly string[]) {
  const observed = new Set<string>();
  for (const logicalName of logicalNames) {
    const name = scopedLabel(prefix, logicalName);
    if (name.length > maximumGithubLabelLength || /[,\r\n]/.test(name)) {
      configProblem('policy.labelPrefix', 'Invalid effective label: ' + name, 'Effective GitHub labels of at most 50 characters', 'alpha:');
    }
    const folded = name.toLowerCase();
    if (observed.has(folded)) {
      configProblem('policy.labelPrefix', 'Conflicting effective label: ' + name, 'Distinct effective labels, including routing markers', 'alpha:');
    }
    observed.add(folded);
  }
}

function scopedStateLabels<T extends Record<string, { name: string; color: string }>>(prefix: string, labels: T | undefined) {
  if (!labels) return undefined;
  return Object.fromEntries(Object.entries(labels).map(([key, label]) => [key, {
    ...label, name: scopedLabel(prefix, label.name),
  }])) as T;
}

type ConfiguredLabel = Record<string, { name: string; color: string }>;
type ReadinessLabels = { issueStateLabels?: ConfiguredLabel; stateLabels?: ConfiguredLabel };

export function resolveLabelConfiguration<T extends ReadinessLabels>(policy: Policy, readiness: T | undefined, tasks: { driver: string; types: string[] }, priorities: Array<string | { name: string }>) {
  const prefix = policy.labelPrefix;
  if (!prefix) return { policy, readiness };
  const names = [
    policy.taskReadyLabel, policy.taskWaitingLabel, policy.taskBacklogLabel,
    activeRoutingLabel, managedRoutingLabel, analysisLabel, legacyFindingLabel,
    ...Object.values(readiness?.issueStateLabels ?? {}).map(label => label.name),
    ...Object.values(readiness?.stateLabels ?? {}).map(label => label.name),
    ...logicalDriverLabels(tasks, priorities),
  ];
  validateScopedLabels(prefix, names);
  return {
    policy: {
      ...policy,
      taskReadyLabel: scopedLabel(prefix, policy.taskReadyLabel),
      taskWaitingLabel: scopedLabel(prefix, policy.taskWaitingLabel),
      taskBacklogLabel: scopedLabel(prefix, policy.taskBacklogLabel),
    },
    readiness: readiness && {
      ...readiness,
      issueStateLabels: scopedStateLabels(prefix, readiness.issueStateLabels),
      stateLabels: scopedStateLabels(prefix, readiness.stateLabels),
    },
  };
}

export function logicalDriverLabels(tasks: { driver: string; types: string[] }, priorities: Array<string | { name: string }>) {
  if (tasks.driver !== 'labels') return [];
  return [
    ...tasks.types.map(type => 'type:' + type),
    ...priorities.map(priority => 'priority:' + (typeof priority === 'string' ? priority : priority.name)),
  ];
}


/** Operational updates revalidate a cloned runtime config against the input schema. */
export function restoreLogicalLabels(config: { policy: Policy; githubReadiness?: ReadinessLabels }) {
  const { policy, githubReadiness } = config;
  const prefix = policy.labelPrefix;
  if (!prefix) return;
  for (const key of ['taskReadyLabel', 'taskWaitingLabel', 'taskBacklogLabel'] as const) {
    policy[key] = policy[key].slice(prefix.length);
  }
  for (const labels of [githubReadiness?.issueStateLabels, githubReadiness?.stateLabels]) {
    for (const label of Object.values(labels ?? {})) label.name = label.name.slice(prefix.length);
  }
}
