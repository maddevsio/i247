import { taskLabelEqual } from '../config/policy.js';
import type { FactoryConfig } from '../config/config.js';
import { intakeStatus } from './intake-approval.js';
import { VerbRefusal } from '../model/verb-refusal.js';

/** Omission is refused after observation so the editor can see the current admission state. */
export function requireEditState(policy: FactoryConfig['policy'], labels: { name: string }[], requested: string | boolean | undefined) {
  const states = { backlog: policy.taskBacklogLabel, waiting: policy.taskWaitingLabel, ready: policy.taskReadyLabel };
  const current = Object.entries(states).find(([, label]) => labels.some(item => taskLabelEqual(item.name, label)))?.[0] ?? 'untriaged';
  if (requested === undefined) throw new VerbRefusal(`task-edit requires --state auto|backlog; current state: ${current}; allowed values: auto, backlog`);
  return current;
}

/** Native dependency observations explain explicit automatic admission. */
export function editStateResult(from: string, labels: string[], policy: FactoryConfig['policy'], approvalGuidance: string | null) {
  const backlog = labels.some(name => taskLabelEqual(name, policy.taskBacklogLabel));
  if (backlog) return { from, to: 'backlog', reason: 'explicit --state backlog' };
  const ready = labels.some(name => taskLabelEqual(name, policy.taskReadyLabel));
  if (ready) return { from, to: 'ready', reason: 'all dependencies closed' };
  const waiting = labels.some(name => taskLabelEqual(name, policy.taskWaitingLabel));
  if (!waiting && approvalGuidance) return { from, to: 'untriaged', reason: approvalGuidance };
  const reason = approvalGuidance ? `open dependencies. ${approvalGuidance}` : 'open dependencies';
  return { from, to: 'waiting', reason };
}

export function admissionLabel(policy: FactoryConfig['policy'], requestedState: string, ready: boolean): string {
  if (requestedState === 'backlog') return policy.taskBacklogLabel;
  return ready ? policy.taskReadyLabel : policy.taskWaitingLabel;
}

export function editAdmissionNext(result: ReturnType<typeof editStateResult>, issue: number) {
  if (result.to === 'ready') return `Coordinator may assign task #${issue}`;
  return result.reason;
}

export function trustedEditGuidance(project: FactoryConfig, original: { number: number; body: string; labels: { name: string }[] },
  body: string, requestedState: string) {
  const settings = project.githubReadiness!;
  if (!settings.trustedApprovers || requestedState !== 'auto') return null;
  const label = project.policy.taskReadyLabel;
  const hasReady = original.labels.some(item => taskLabelEqual(item.name, label));
  if (body === original.body && intakeStatus(settings, original, label, hasReady).approved) return null;
  return `Ask a trusted maintainer to reapply ${label} after the latest issue edit.`;
}

export function withholdUnapprovedReady(labels: string[], readyLabel: string, guidance: string | null) {
  return guidance ? labels.filter(label => !taskLabelEqual(label, readyLabel)) : labels;
}

export function backlogWarning(project: FactoryConfig, original: Parameters<typeof trustedEditGuidance>[1], requestedState: string) {
  const label = project.policy.taskReadyLabel;
  if (requestedState !== 'backlog' || !original.labels.some(item => taskLabelEqual(item.name, label))) return null;
  const settings = project.githubReadiness!;
  if (!settings.trustedApprovers) return `This removes ${label}. Use an authorized automatic transition after dependencies close to regain admission.`;
  let verified = false;
  try {
    verified = intakeStatus(settings, original, label, true).approved;
  } catch {
    // Removing the label is authorized independently of approval observation.
  }
  const consequence = verified ? 'Verified READY approval will be lost.' : 'READY approval was not verified.';
  return `This removes ${label}. ${consequence} After final edits and dependency closure, a trusted approver replaces ${project.policy.taskBacklogLabel} with ${label} on GitHub.`;
}
