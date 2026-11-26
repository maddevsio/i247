import type { FactoryConfig } from '../config/config.js';
import { nativeDependencies, readNativeIssue } from './native-read.js';
import { observeDeliveryBlocker } from './native-policy.js';
import type { NativeIssue } from './native-schema.js';
import { TaskAdmissionBlocked } from '../model/verb-refusal.js';

/** Relations are native readiness input even when task body requirements are unchanged. */
export function requireNativeDependencies(issue: NativeIssue) {
  if (issue.state === 'CLOSED') throw new TaskAdmissionBlocked('Only open native tasks may be admitted');
  requireNativeIssueType(issue);
  const dependencies = nativeDependencies(issue);
  const open = dependencies.items.filter(item => !item.satisfied);
  if (open.length) throw new TaskAdmissionBlocked(`Open native dependencies: ${open.map(item => item.reference).join(', ')}`);
  return dependencies;
}

export function observeDeliveryAdmission(project: FactoryConfig, number: number) {
  const native = readNativeIssue(project.githubReadiness!.repository, number);
  if (native.state === 'CLOSED') return null;
  requireNativeDependencies(native);
  return observeDeliveryBlocker(project, number, native);
}

export function requireNativeIssueType(issue: NativeIssue) {
  if (issue.issueType === null) throw new TaskAdmissionBlocked('Native issue type missing; migrate metadata or edit --type before admission');
  return issue.issueType;
}
