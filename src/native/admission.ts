import type { FactoryConfig } from '../config/config.js';
import { nativeDependencies, readNativeIssue } from './read.js';
import { observeDeliveryBlocker } from './policy.js';
import type { NativeIssue } from './schema.js';
import { VerbRefusal } from '../model/verb-refusal.js';

/** Relations are native readiness input even when task body requirements are unchanged. */
export function requireNativeDependencies(issue: NativeIssue) {
  if (issue.state === 'CLOSED') throw new VerbRefusal('Only open native tasks may be admitted');
  requireNativeIssueType(issue);
  const dependencies = nativeDependencies(issue);
  if (!dependencies.complete) throw new VerbRefusal('Native dependencies are incomplete; re-observe');
  const open = dependencies.items.filter(item => !item.satisfied);
  if (open.length) throw new VerbRefusal(`Open native dependencies: ${open.map(item => item.reference).join(', ')}`);
  return dependencies;
}

export function observeDeliveryAdmission(project: FactoryConfig, number: number) {
  const native = readNativeIssue(project.githubReadiness!.repository, number);
  if (native.state === 'CLOSED') return null;
  requireNativeDependencies(native);
  return observeDeliveryBlocker(project, number, native);
}

export function requireNativeIssueType(issue: NativeIssue) {
  if (issue.issueType === null) throw new VerbRefusal('Native issue type missing; migrate metadata or edit --type before admission');
  return issue.issueType;
}
