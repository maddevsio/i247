import type { threadObservationSensor } from './sensor.js';

type Data = Awaited<ReturnType<typeof threadObservationSensor>>;
type Subject = Data['subjects'][number];

function stableSubject(subject: Subject) {
  const stable = { ...subject, binding: { ...subject.binding } };
  Reflect.deleteProperty(stable, 'brief');
  if (subject.binding.registered) {
    stable.binding.registered = { ...subject.binding.registered };
    Reflect.deleteProperty(stable.binding.registered, 'observedAt');
  }
  const observation = subject.observation;
  if (observation) {
    const runtime = observation.queue.runtime ? { ...observation.queue.runtime } : null;
    if (runtime) Reflect.deleteProperty(runtime, 'observedAt');
    stable.observation = { ...observation, context: { ...observation.context }, queue: { ...observation.queue, runtime } };
    Reflect.deleteProperty(stable.observation, 'collectedAt');
    Reflect.deleteProperty(stable.observation.context, 'observedAt');
    Reflect.deleteProperty(stable.observation.context, 'ageMs');
    Reflect.deleteProperty(stable.observation.queue, 'observedAt');
    Reflect.deleteProperty(stable.observation.queue, 'oldestAgeMs');
  }
  // Clock-derived values remain in delivered facts; threshold crossings compare separately.
  return stable;
}

/** Specific owning projection; never substitute remembered values into the delivered observation. */
export function threadObservationComparison(raw: unknown) {
  const data = raw as Data | null;
  if (!data || !Array.isArray(data.subjects)) return raw;
  return { status: data.status, audience: data.audience,
    subjects: data.subjects.map(stableSubject) };
}
