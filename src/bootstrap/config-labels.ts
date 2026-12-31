import { activeRoutingLabel, analysisLabel, managedRoutingLabel, logicalDriverLabels, scopedLabel } from '../config/cooperative-labels.js';
import { z } from 'zod';
import { githubPages } from '../pr/observation.js';
import type { FactoryConfig } from '../config/config.js';
import { githubExec } from '../github/process.js';
import { VerbRefusal } from '../model/verb-refusal.js';

export function configuredLabels(project: FactoryConfig) {
  const settings = project.githubReadiness;
  const names = ['taskReadyLabel', 'taskWaitingLabel', 'taskBacklogLabel'] as const;
  const prefix = project.policy.labelPrefix;
  const builtIn = prefix ? [analysisLabel, managedRoutingLabel, activeRoutingLabel, ...logicalDriverLabels(project.tasks, project.priorities)] : [analysisLabel];
  return new Map<string, { path: string; color: string }>([
    ...names.map(key => [project.policy[key], { path: `policy.${key}`, color: 'ededed' }] as const),
    ...builtIn.map(name => [scopedLabel(prefix, name), { path: 'githubReadiness', color: 'ededed' }] as const),
    ...stateLabels('issueStateLabels', settings?.issueStateLabels),
    ...stateLabels('stateLabels', settings?.stateLabels),
  ]);
}

function stateLabels(field: string, labels: Record<string, { name: string; color: string }> | undefined) {
  return Object.entries(labels ?? {}).map(([key, label]) =>
    [label.name, { path: `githubReadiness.${field}.${key}.name`, color: label.color }] as const);
}

const labelSchema = z.object({ name: z.string() });

export function observedLabelNames(repository: string) {
  return new Set(githubPages(`repos/${repository}/labels`, labelSchema).map(label => label.name.toLowerCase()));
}

/** Explicit onboarding step: create missing labels and reconcile configured colors. */
export function bootstrapLabels(project: FactoryConfig) {
  const settings = project.githubReadiness;
  if (!settings) throw new VerbRefusal('Project has no configured GitHub readiness contract');
  const labels = configuredLabels(project);
  for (const [name, { color }] of labels) {
    githubExec('gh', ['label', 'create', name, '--repo', settings.repository, '--color', color, '--force'], { encoding: 'utf8', timeout: 30000, stdio: ['ignore', 'pipe', 'pipe'] });
  }
  const observed = observedLabelNames(settings.repository);
  const missing = [...labels.keys()].filter(name => !observed.has(name.toLowerCase()));
  if (missing.length) throw new VerbRefusal(`Configured label readback missing: ${missing.join(', ')}; retry config labels`);
  return [...labels.keys()];
}
