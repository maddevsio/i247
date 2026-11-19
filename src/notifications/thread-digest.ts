import type { threadObservationSensor } from '../sensors/thread-observation/sensor.js';

type Observation = ReturnType<typeof threadObservationSensor>;
type Subject = Observation['subjects'][number];
type Facts = NonNullable<Subject['observation']>;
type Queue = Facts['queue'];

function executionLabel(runtime: Queue['runtime'], ru: boolean) {
  switch (runtime?.execution) {
    case 'active-run': return ru ? 'работает' : 'running';
    case 'background-wait': return ru
      ? `ждёт фоновые операции (${runtime!.backgroundTaskCount})`
      : `waiting on background operations (${runtime!.backgroundTaskCount})`;
    case 'runtime-request-wait-unclassified': return ru ? 'ждёт ответа среды' : 'waiting on runtime request';
    case 'thread-wait': return ru ? 'ждёт тред' : 'waiting on thread';
    case 'completed': return ru ? 'завершил работу' : 'completed';
    default: return runtime?.execution ?? (ru ? 'состояние неизвестно' : 'state unknown');
  }
}

function queueLabel(queue: Queue | undefined, threshold: number | null | undefined, ru: boolean) {
  const count = queue?.visibleQueuedCount;
  if (count == null) return ru ? 'очередь не измерена' : 'queue unavailable';
  const bound = queue!.complete ? '' : ru ? 'не менее ' : 'at least ';
  const hint = threshold != null && count > threshold
    ? ru ? ' · проверить, меняет ли очередь текущую работу' : ' · check whether queued messages change the current work'
    : '';
  return `${ru ? 'очередь' : 'queue'} ${bound}${count}${hint}`;
}

function subjectLine(subject: Subject, threshold: number | null | undefined, ru: boolean) {
  const facts = subject.observation;
  const queue = facts?.queue;
  const ratio = facts?.context.fillRatio;
  const context = typeof ratio === 'number' ? ` · ${ru ? 'контекст' : 'context'} ${Math.round(ratio * 100)}%` : '';
  const label = subject.issue === undefined ? subject.subjectRole : `${subject.subjectRole} #${subject.issue}`;
  return `${label} · ${executionLabel(queue?.runtime ?? null, ru)}${context} · ${queueLabel(queue, threshold, ru)}`;
}

export function threadDigest(raw: unknown, language: string) {
  const data = raw as Observation | null;
  if (!data || !('rosterComplete' in data)) return undefined;
  const ru = language.startsWith('ru');
  return [ru ? 'Треды T3' : 'T3 threads', ...data.subjects.map(subject =>
    subjectLine(subject, data.queueThreshold, ru))].join('\n');
}
