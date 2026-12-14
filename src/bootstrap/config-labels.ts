import type { FactoryConfig } from '../config/config.js';
import { githubExec } from '../github/process.js';
import { VerbRefusal } from '../model/verb-refusal.js';

export function configuredLabels(project: FactoryConfig) {
  const settings = project.githubReadiness;
  const names = ['taskReadyLabel', 'taskWaitingLabel', 'taskBacklogLabel'] as const;
  return new Map([
    ...names.map(key => [project.policy[key], { path: `policy.${key}`, color: 'ededed' }] as const),
    ['needs-analysis', { path: 'githubReadiness', color: 'ededed' }],
    ...stateLabels('issueStateLabels', settings?.issueStateLabels),
    ...stateLabels('stateLabels', settings?.stateLabels),
  ]);
}

function stateLabels(field: string, labels: Record<string, { name: string; color: string }> | undefined) {
  return Object.entries(labels ?? {}).map(([key, label]) =>
    [label.name, { path: `githubReadiness.${field}.${key}.name`, color: label.color }] as const);
}

/** Explicit onboarding step: create missing labels and reconcile configured colors. */
export function bootstrapLabels(project: FactoryConfig) {
  const settings = project.githubReadiness;
  if (!settings) throw new VerbRefusal('Project has no configured GitHub readiness contract');
  const labels = configuredLabels(project);
  for (const [name, { color }] of labels) {
    githubExec('gh', ['label', 'create', name, '--repo', settings.repository, '--color', color, '--force'], { encoding: 'utf8', timeout: 30000, stdio: ['ignore', 'pipe', 'pipe'] });
  }
  return [...labels.keys()];
}
