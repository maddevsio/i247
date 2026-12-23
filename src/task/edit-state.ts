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

export function editAdmissionNext(result: ReturnType<typeof editStateResult>, configFlag: string, issue: number) {
  if (result.to === 'ready') return `Coordinator may assign task #${issue}`;
  if (result.to !== 'untriaged') return result.reason;
  return `With ordinary gh authentication as a trusted GitHub maintainer, the coordinator runs i247 task-ready${configFlag} --role coordinator --session '<bound-coordinator-session>' --issue ${issue}`;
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
