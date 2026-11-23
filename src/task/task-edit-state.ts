import { taskLabelEqual } from '../config/policy.js';
import type { FactoryConfig } from '../config/config.js';
import { VerbRefusal } from '../model/verb-refusal.js';

/** Omission is refused after observation so the editor can see the current admission state. */
export function requireEditState(policy: FactoryConfig['policy'], labels: { name: string }[], requested: string | boolean | undefined) {
  const states = { backlog: policy.taskBacklogLabel, waiting: policy.taskWaitingLabel, ready: policy.taskReadyLabel };
  const current = Object.entries(states).find(([, label]) => labels.some(item => taskLabelEqual(item.name, label)))?.[0] ?? 'untriaged';
  if (requested === undefined) throw new VerbRefusal(`task-edit requires --state auto|backlog; current state: ${current}; allowed values: auto, backlog`);
  return current;
}

/** Native dependency observations explain explicit automatic admission. */
export function editStateResult(from: string, labels: string[], policy: FactoryConfig['policy']) {
  const backlog = labels.some(name => taskLabelEqual(name, policy.taskBacklogLabel));
  if (backlog) return { from, to: 'backlog', reason: 'explicit --state backlog' };
  const ready = labels.some(name => taskLabelEqual(name, policy.taskReadyLabel));
  if (ready) return { from, to: 'ready', reason: 'all dependencies closed' };
  return { from, to: 'waiting', reason: 'open dependencies' };
}

export function admissionLabel(policy: FactoryConfig['policy'], requestedState: string, ready: boolean): string {
  if (requestedState === 'backlog') return policy.taskBacklogLabel;
  return ready ? policy.taskReadyLabel : policy.taskWaitingLabel;
}
