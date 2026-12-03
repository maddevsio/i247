import { eligibleWorkerRoles } from '../sensors/thread-observation/current-roster.js';
import type { FactoryConfig } from '../config/config.js';
import { localeMessages } from '../locales/locale-catalog.js';
import type { threadObservationSensor } from '../sensors/thread-observation/sensor.js';

export type WorkerCount = number | null | { confirmedActive: number; unknownStates: number };

type Subject = Awaited<ReturnType<typeof threadObservationSensor>>['subjects'][number];

function latestWorkers(subjects: Subject[], roles: string[]) {
  const workers = new Map<string, Subject>();
  for (const subject of subjects.filter(subject => subject.worker && roles.includes(subject.subjectRole))) {
    const thread = subject.binding.threadId;
    if (!thread) return null;
    const old = workers.get(thread);
    const at = (value: Subject) => Date.parse(value.observation?.queue.runtime?.observedAt ?? '');
    if (!old || !Number.isFinite(at(old)) || at(subject) > at(old)) workers.set(thread, subject);
  }
  return [...workers.values()];
}

/** Count only the supplied acquisition; missing configured coverage remains unknown, never a fabricated zero. */
export function activeWorkerCount(config: FactoryConfig, raw: unknown, now: number): WorkerCount {
  const roles = eligibleWorkerRoles(config);
  const data = raw as Awaited<ReturnType<typeof threadObservationSensor>> | undefined;
  if (!roles.length || !Array.isArray(data?.subjects)) return null;
  const complete = 'rosterComplete' in data ? data.rosterComplete : undefined;
  if (complete === false) return null;
  const workers = latestWorkers(data.subjects, roles);
  if (!workers || complete === undefined && (!workers.length || roles.some(role => !workers.some(worker => worker.subjectRole === role)))) return null;
  const freshMs = config.sensors!['thread-observation'].threadObservation!.freshnessMs ?? config.policy.capacityFreshMs;
  const known = workers.filter(worker => {
    const runtime = worker.observation?.queue.runtime;
    const age = now - Date.parse(runtime?.observedAt ?? '');
    return runtime && worker.binding.stateStatus === 'available' && !worker.binding.mismatch
      && runtime.execution !== 'runtime-request-wait-unclassified' && age >= 0 && age <= freshMs;
  });
  const confirmedActive = known.filter(worker => worker.observation!.queue.runtime!.execution === 'active-run').length;
  const unknownStates = workers.length - known.length;
  if (!unknownStates) return confirmedActive;
  return complete ? { confirmedActive, unknownStates } : null;
}

export function workerDigest(active: WorkerCount | undefined, language: string) {
  const { workers, workersPartial } = localeMessages(language).digest;
  if (active && typeof active === 'object') return workersPartial(active.confirmedActive, active.unknownStates);
  return workers(active);
}
