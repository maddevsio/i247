import type { FactoryConfig } from '../config/config.js';
import type { threadObservationSensor } from '../sensors/thread-observation/sensor.js';

type Subject = ReturnType<typeof threadObservationSensor>['subjects'][number];

function eligibleRoles(config: FactoryConfig) {
  return (config.sensors?.['thread-observation']?.threadObservation?.workerRoles ?? []).filter(role => {
    const settings = config.roles[role];
    return config.topology.actors[role]?.placement === 'delegate' && !settings.permissions.some(permission => ['supervision.read', 'task.assign'].includes(permission));
  });
}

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
export function activeWorkerCount(config: FactoryConfig, raw: unknown, now: number): number | null {
  const roles = eligibleRoles(config);
  const data = raw as ReturnType<typeof threadObservationSensor> | undefined;
  if (!roles.length || !Array.isArray(data?.subjects)) return null;
  const workers = latestWorkers(data.subjects, roles);
  if (!workers?.length || roles.some(role => !workers.some(worker => worker.subjectRole === role))) return null;
  const freshMs = config.sensors!['thread-observation'].threadObservation!.freshnessMs ?? config.policy.capacityFreshMs;
  const known = workers.every(worker => {
    const runtime = worker.observation?.queue.runtime;
    const age = now - Date.parse(runtime?.observedAt ?? '');
    return runtime && worker.binding.stateStatus === 'available' && !worker.binding.mismatch
      && runtime.execution !== 'runtime-request-wait-unclassified' && age >= 0 && age <= freshMs;
  });
  return known ? workers.filter(worker => worker.observation!.queue.runtime!.execution === 'active-run').length : null;
}

export function workerDigest(active: number | null | undefined, language: string) {
  return language.startsWith('ru') ? `Воркеры\nАктивные: ${active ?? 'нет полных данных'}`
    : `Workers\nActive: ${active ?? 'incomplete data'}`;
}
