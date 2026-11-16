import type { FactoryConfig } from '../config/config.js';
import { githubExec } from '../github/github-process.js';
import { VerbRefusal } from '../model/verb-refusal.js';

/** Explicit onboarding step: create missing labels and reconcile configured colors. */
export function bootstrapLabels(project: FactoryConfig['projects'][string]) {
  const settings = project.githubReadiness;
  if (!settings) throw new VerbRefusal('Project has no configured GitHub readiness contract');
  const policy = project.policy;
  const labels = new Map([
    ...[policy.taskReadyLabel, policy.taskWaitingLabel, policy.taskBacklogLabel, 'needs-analysis'].map(name => [name, 'ededed'] as const),
    ...Object.values(settings.issueStateLabels ?? {}).map(label => [label.name, label.color] as const),
    ...Object.values(settings.stateLabels ?? {}).map(label => [label.name, label.color] as const),
  ]);
  for (const [name, color] of labels) {
    githubExec('gh', ['label', 'create', name, '--repo', settings.repository, '--color', color, '--force'], { encoding: 'utf8', timeout: 30000, stdio: ['ignore', 'pipe', 'pipe'] });
  }
  return [...labels.keys()];
}
