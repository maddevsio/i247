import { expect, it } from 'vitest';
import { activeWorkerCount, workerDigest } from '../../src/notifications/worker-digest.js';
import { configuration } from '../fixtures/config-fixture.js';
import { sensorConfigSchema } from '../../src/config/sensor-config.js';
import { workerSubject as subject, workerNow as now } from '../fixtures/notifications/worker-fixture.js';

function settings() {
  const config = configuration();
  config.sensors = { 'thread-observation': sensorConfigSchema.parse({ threadObservation: { workerRoles: ['implementer', 'reviewer'], freshnessMs: 1000 } }) };
  return config;
}

it('does not turn absent worker coverage into zero, including the installed empty workerRoles setting', () => {
  const config = configuration();
  expect(activeWorkerCount(config, { subjects: [] }, now)).toBeNull();
  config.sensors = { 'thread-observation': sensorConfigSchema.parse({ threadObservation: { workerRoles: [] } }) };
  expect(activeWorkerCount(config, { subjects: [subject('supervisor', 'sup')] }, now)).toBeNull();
  expect(activeWorkerCount(settings(), undefined, now)).toBeNull();
  expect(activeWorkerCount(settings(), { subjects: [] }, now)).toBeNull();
  expect(activeWorkerCount(settings(), { subjects: [subject('implementer', 'one')] }, now)).toBeNull();
  expect(workerDigest(null, 'ru')).toBe('Воркеры\nАктивные: нет полных данных');
  expect(workerDigest(undefined, 'en')).toBe('Workers\nActive: incomplete data');
  expect(workerDigest(undefined, 'RU-RU')).toBe('Воркеры\nАктивные: нет полных данных');
});

it('counts fresh executing threads once, includes reviewers and excludes supervisory/coordinating roles', () => {
  const config = settings();
  config.topology = { ...config.topology, entrypoint: 'supervisor',
    actors: { ...config.topology.actors, coordinator: { placement: 'delegate', parent: 'supervisor' } } };
  config.sensors!['thread-observation'].threadObservation!.workerRoles.push('supervisor', 'coordinator');
  const older = subject('implementer', 'one', false);
  older.observation.queue.runtime!.observedAt = '2030-01-01T11:59:00Z';
  const data = { subjects: [older, subject('implementer', 'one'), subject('implementer', 'two'), subject('reviewer', 'review'),
    subject('supervisor', 'sup'), subject('coordinator', 'crd'), older] };
  const before = structuredClone(data);
  expect(activeWorkerCount(config, data, now)).toBe(3);
  expect(data).toEqual(before);
  expect(workerDigest(3, 'ru')).toContain('Активные: 3');
  expect(workerDigest(0, 'en')).toContain('Active: 0');
});

it('reports zero only after known fresh observations and remains unknown for stale or unavailable worker facts', () => {
  const config = settings();
  const impl = subject('implementer', 'one', false);
  const review = subject('reviewer', 'review', false);
  const data = { subjects: [impl, review] };
  expect(activeWorkerCount(config, data, now)).toBe(0);
  expect(activeWorkerCount(config, data, now + 1001)).toBeNull();
  expect(activeWorkerCount(config, data, now - 1)).toBeNull();
  delete config.sensors!['thread-observation'].threadObservation!.freshnessMs;
  expect(activeWorkerCount(config, data, now)).toBe(0);
  impl.binding.mismatch = true;
  expect(activeWorkerCount(config, data, now)).toBeNull();
  impl.binding.mismatch = false; impl.binding.stateStatus = 'unavailable';
  expect(activeWorkerCount(config, data, now)).toBeNull();
  impl.binding.stateStatus = 'available'; impl.observation.queue.runtime = null;
  expect(activeWorkerCount(config, data, now)).toBeNull();
  data.subjects.push(subject('implementer', 'one'));
  expect(activeWorkerCount(config, data, now)).toBe(1);
  impl.binding.threadId = '';
  expect(activeWorkerCount(config, data, now)).toBeNull();
});

it('does not classify an unclassified runtime-request wait as observed idle work', () => {
  const data = { subjects: [subject('implementer', 'one', true, 1), subject('reviewer', 'review', false)] };
  expect(data.subjects[0].observation.queue.runtime!.execution).toBe('runtime-request-wait-unclassified');
  expect(activeWorkerCount(settings(), data, now)).toBeNull();
});


it('keeps a confirmed lower bound and counts unknown states for a complete roster', () => {
  const subjects = [subject('implementer', 'one'), subject('implementer', 'two', false),
    subject('reviewer', 'review', false), subject('implementer', 'four', true, 1)];
  const data = { subjects, rosterComplete: true };
  const partial = activeWorkerCount(settings(), data, now);
  expect(partial).toEqual({ confirmedActive: 1, unknownStates: 1 });
  expect(workerDigest(partial, 'en')).toBe('Workers\nActive: at least 1; unknown states: 1');
  expect(activeWorkerCount(settings(), { ...data, subjects: subjects.slice(1) }, now)).toEqual({ confirmedActive: 0, unknownStates: 1 });
  expect(activeWorkerCount(settings(), { ...data, rosterComplete: false }, now)).toBeNull();
});
