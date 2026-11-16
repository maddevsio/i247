import { taskLabelEqual } from '../config/policy.js';
import type { FactoryConfig } from '../config/config.js';
import { VerbRefusal } from '../model/verb-refusal.js';

/** Omission is refused after observation so the editor can see the current admission state. */
export function requireEditState(policy: FactoryConfig['projects'][string]['policy'], labels: { name: string }[], requested: string | boolean | undefined) {
  const states = { backlog: policy.taskBacklogLabel, waiting: policy.taskWaitingLabel, ready: policy.taskReadyLabel };
  const current = Object.entries(states).find(([, label]) => labels.some(item => taskLabelEqual(item.name, label)))?.[0] ?? 'untriaged';
  if (requested === undefined) throw new VerbRefusal(`task-edit requires --state auto|backlog; current state: ${current}; allowed values: auto, backlog`);
  return current;
}

/** Native dependency observations explain explicit automatic admission. */
export function editStateResult(from: string, labels: string[], policy: FactoryConfig['projects'][string]['policy']) {
  const backlog = labels.some(name => taskLabelEqual(name, policy.taskBacklogLabel));
  const ready = labels.some(name => taskLabelEqual(name, policy.taskReadyLabel));
  return { from, to: backlog ? 'backlog' : ready ? 'ready' : 'waiting', reason: backlog ? 'explicit --state backlog' : ready ? 'all dependencies closed' : 'open dependencies' };
}
