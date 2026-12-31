import { ensureLabel, targetedLabels } from '../pr/targeted-labels.js';
import { z } from 'zod';
import { activeRoutingLabel, managedRoutingLabel, scopedLabel } from '../config/cooperative-labels.js';
import { taskLabelEqual, type Policy } from '../config/policy.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { githubPages } from '../pr/observation.js';

const label = z.object({ name: z.string() });
type Label = z.infer<typeof label>;
type RoutingPolicy = Pick<Policy, 'labelPrefix' | 'taskReadyLabel' | 'taskWaitingLabel' | 'taskBacklogLabel'>;
const ownerAndSuffix = /^([a-z0-9][a-z0-9_-]*:)(.+)$/i;

export function cooperativeOwners(policy: RoutingPolicy, labels: readonly Label[]) {
  const prefix = policy.labelPrefix;
  if (!prefix) return [];
  const suffixes = new Set([
    policy.taskReadyLabel.slice(prefix.length).toLowerCase(),
    policy.taskWaitingLabel.slice(prefix.length).toLowerCase(),
    policy.taskBacklogLabel.slice(prefix.length).toLowerCase(),
    managedRoutingLabel, activeRoutingLabel,
  ]);
  const owners = new Set<string>();
  for (const { name } of labels) {
    const route = ownerAndSuffix.exec(name.toLowerCase());
    if (route && suffixes.has(route[2])) owners.add(route[1]);
  }
  return [...owners].sort();
}

export function issueOwnedByPrefix(policy: RoutingPolicy, labels: readonly Label[]) {
  if (!policy.labelPrefix) return true;
  const owners = cooperativeOwners(policy, labels);
  return owners.length === 1 && owners[0] === policy.labelPrefix.toLowerCase();
}

export function requireIssueOwnership(policy: RoutingPolicy, repository: string, issue: number) {
  if (!policy.labelPrefix) return undefined;
  const labels = observeIssueRoutingLabels(repository, issue);
  if (!issueOwnedByPrefix(policy, labels)) {
    const owners = cooperativeOwners(policy, labels);
    const detail = owners.length ? `routing owners ${owners.join(', ')}` : 'no routing owner';
    throw new VerbRefusal(`Issue #${issue} has ${detail}; verify release and route explicitly before retrying`);
  }
  return labels;
}

export function observeIssueRoutingLabels(repository: string, issue: number) {
  try {
    return githubPages(`repos/${repository}/issues/${issue}/labels`, label);
  } catch (error) {
    throw new VerbRefusal(`Cannot verify complete ownership labels on #${issue}; retry after restoring GitHub access`, { cause: error });
  }
}

export function requireActiveRoute(policy: RoutingPolicy, labels: readonly Label[] | undefined, issue: number) {
  if (labels && !activeRoutePresent(policy, labels)) {
    throw new VerbRefusal(`Issue #${issue} is missing its active routing marker; repair the assignment before retrying`);
  }
}

export function activeRoutePresent(policy: RoutingPolicy, labels: readonly Label[]) {
  return Boolean(policy.labelPrefix && routingLabelPresent(labels, scopedLabel(policy.labelPrefix, activeRoutingLabel)));
}

function routingLabelPresent(labels: readonly Label[], name: string) {
  return labels.some(label => taskLabelEqual(label.name, name));
}

export function syncCooperativeMarkers(policy: RoutingPolicy, repository: string, issue: number, active: boolean) {
  const labels = requireIssueOwnership(policy, repository, issue);
  if (!labels) return;
  const managed = scopedLabel(policy.labelPrefix, managedRoutingLabel);
  const marker = scopedLabel(policy.labelPrefix, activeRoutingLabel);
  const additions = [managed, ...(active ? [marker] : [])].filter(name => !routingLabelPresent(labels, name));
  const removals = !active && routingLabelPresent(labels, marker) ? [marker] : [];
  if (additions.length) ensureLabel(repository, ...additions);
  if (additions.length || removals.length) targetedLabels(repository, issue, additions, removals);
  const verified = requireIssueOwnership(policy, repository, issue)!;
  if (!routingLabelPresent(verified, managed) || routingLabelPresent(verified, marker) !== active) {
    throw new VerbRefusal(`Issue #${issue} routing marker readback mismatch; retry the same operation`);
  }
}

export function publishScopedAdmission(policy: RoutingPolicy, repository: string, issue: number, desired: readonly string[]) {
  const observed = requireIssueOwnership(policy, repository, issue)!;
  const admission = [policy.taskReadyLabel, policy.taskWaitingLabel, policy.taskBacklogLabel];
  const desiredAdmission = desired.filter(name => admission.some(label => taskLabelEqual(label, name)));
  const remove = observed.map(label => label.name).filter(name =>
    admission.some(label => taskLabelEqual(label, name)) && !desiredAdmission.some(label => taskLabelEqual(label, name)));
  const managed = scopedLabel(policy.labelPrefix, managedRoutingLabel);
  const add = [...desiredAdmission, managed].filter(name => !routingLabelPresent(observed, name));
  if (add.length) ensureLabel(repository, ...add);
  if (add.length || remove.length) targetedLabels(repository, issue, add, remove);
  requireIssueOwnership(policy, repository, issue);
}

export function issueInCooperativeScope(policy: RoutingPolicy, repository: string, issue: number) {
  return !policy.labelPrefix || issueOwnedByPrefix(policy, observeIssueRoutingLabels(repository, issue));
}
