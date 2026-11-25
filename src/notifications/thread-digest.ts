import { percentScale } from '../model/percent.js';
import type { threadObservationSensor } from '../sensors/thread-observation/sensor.js';
import { localeMessages } from '../locales/locale-catalog.js';

type Observation = Awaited<ReturnType<typeof threadObservationSensor>>;
type Subject = Observation['subjects'][number];
type Facts = NonNullable<Subject['observation']>;
type Queue = Facts['queue'];
type ThreadMessages = ReturnType<typeof localeMessages>['threads'];

function executionLabel(runtime: Queue['runtime'], copy: ThreadMessages) {
  switch (runtime?.execution) {
    case 'active-run': return copy.execution.running;
    case 'background-wait': return copy.background(runtime!.backgroundTaskCount);
    case 'runtime-request-wait-unclassified': return copy.execution.runtime;
    case 'thread-wait': return copy.execution.thread;
    case 'completed': return copy.execution.completed;
    case undefined:
    default: return runtime?.execution ?? copy.execution.unknown;
  }
}

function queueLabel(queue: Queue | undefined, threshold: number | null | undefined, copy: ThreadMessages, warning?: string | null) {
  const count = queue?.visibleQueuedCount;
  if (count == null) return ` · ${copy.queue.unavailable}`;
  const bound = queue!.complete ? '' : copy.queue.atLeast;
  const hint = queue!.complete && threshold != null && count > threshold ? ` · ${copy.threshold(threshold)}` : '';
  if (queue!.complete && warning?.startsWith(`A new QUEUE message would be behind ${count} pending messages`)) return hint;
  return ` · ${copy.queue.label} ${bound}${count}${hint}`;
}

function subjectLine(subject: Subject, threshold: number | null | undefined, copy: ThreadMessages) {
  const facts = subject.observation;
  const queue = facts?.queue;
  const ratio = facts?.context.fillRatio;
  const context = typeof ratio === 'number' ? ` · ${copy.context} ${Math.round(ratio * percentScale)}%` : '';
  const label = subject.issue === undefined ? subject.subjectRole : `${subject.subjectRole} #${subject.issue}`;
  const age = queue?.oldestAgeMs;
  const wait = typeof age === 'number' ? ` · ${copy.oldestWait(age)}` : '';
  const warning = subject.queueWarning ? ` · ${subject.queueWarning}` : '';
  return `${label} · ${executionLabel(queue?.runtime ?? null, copy)}${context}${queueLabel(queue, threshold, copy, subject.queueWarning)}${wait}${warning}`;
}

export function threadDigest(raw: unknown, language: string) {
  const data = raw as Observation | null;
  if (!data || !('rosterComplete' in data)) return undefined;
  const copy = localeMessages(language).threads;
  return [copy.title, ...data.subjects.map(subject => subjectLine(subject, data.queueThreshold, copy))].join('\n');
}
