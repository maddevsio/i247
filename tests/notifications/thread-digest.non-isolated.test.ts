import { expect, it } from 'vitest';
import { compactDigest } from '../../src/notifications/compact-digest.js';
import { projectThreadObservation } from '../../src/sensors/thread-observation/observation.js';
import { snapshot } from '../sensors/thread-observation/fixtures.js';
import { digestFixture } from '../fixtures/digest-fixture.js';

it('shows verified list counts including a partial page and does not infer queues from runtime waits', () => {
  const input = snapshot();
  input.runtime!.thread.activeRunId = 'active';
  const rendered = (language: string) => {
    const report = digestFixture().digest!;
    report.sensors[0] = { ...report.sensors[0], id: 'thread-observation', status: 'observed', data: {
      rosterComplete: true, queueThreshold: 0, subjects: [{ subjectRole: 'IMP', issue: 778, observation: projectThreadObservation(input) }],
    } };
    return compactDigest(report, false, language);
  };
  expect(rendered('ru')).toContain('IMP #778 · работает · контекст 80% · очередь 0');
  const queuedItem = { queuedRunId: 'queued', text: 'Controlled queued message', truncated: true };
  input.queue!.pages = [{ items: [queuedItem, queuedItem], nextCursor: 2 }];
  expect(rendered('ru')).toContain('очередь не менее 1');
  expect(rendered('en')).toContain('queue at least 1');
  expect(rendered('en')).not.toContain('threshold 0 crossed');
  input.queue!.pages.push({ items: [{ queuedRunId: 'next' }], nextCursor: null });
  expect(rendered('en')).toContain('IMP #778 · running · context 80% · queue 2 · threshold 0 crossed');
  expect(rendered('ru')).toContain('очередь 2 · превышен порог 0');
  input.runtime!.thread.activeRunId = null;
  input.runtime!.thread.pendingBackgroundTasks = [{ taskId: 'background', kind: 'worker' }];
  input.queue = null;
  expect(rendered('ru')).toContain('ждёт фоновые операции (1) · контекст 80% · очередь не измерена');
  expect(rendered('en')).toContain('waiting on background operations (1) · context 80% · queue unavailable');
});

it('keeps runtime waits distinct from a verified empty message queue and renders unknown thread facts', () => {
  const input = snapshot();
  input.context = null;
  input.runtime!.thread.pendingRequestCount = 7;
  const report = digestFixture().digest!;
  report.sensors[0] = { ...report.sensors[0], id: 'thread-observation', status: 'observed', data: {
    rosterComplete: false, queueThreshold: null, subjects: [
      { subjectRole: 'CRD', observation: projectThreadObservation(input) },
      { subjectRole: 'SUP' },
    ],
  } };
  expect(compactDigest(report)).toContain(
    'CRD · waiting on runtime request · queue 0\nSUP · state unknown · queue unavailable');
  expect(compactDigest(report, false, 'ru')).toContain(
    'CRD · ждёт ответа среды · очередь 0\nSUP · состояние неизвестно · очередь не измерена');
});

it('distinguishes a thread wait, a completed run, and a failed run in the role digest', () => {
  const input = snapshot();
  const thread = input.runtime!.thread;
  thread.blockedOnThreadWait = true;
  const waiting = projectThreadObservation(input);
  thread.blockedOnThreadWait = false;
  const completed = projectThreadObservation(input);
  thread.status = 'failed';
  const failed = projectThreadObservation(input);
  const report = digestFixture().digest!;
  report.sensors[0] = { ...report.sensors[0], id: 'thread-observation', status: 'observed', data: {
    rosterComplete: true, queueThreshold: null, subjects: [
      { subjectRole: 'CRD', observation: waiting },
      { subjectRole: 'IMP', observation: completed },
      { subjectRole: 'REV', observation: failed },
    ],
  } };
  const english = compactDigest(report);
  expect(english).toContain('CRD · waiting on thread · context 80% · queue 0');
  expect(english).toContain('IMP · completed · context 80% · queue 0');
  expect(english).toContain('REV · failed · context 80% · queue 0');
  expect(compactDigest(report, false, 'de-DE')).toBe(english);
  const russian = compactDigest(report, false, 'ru');
  expect(russian).toContain('CRD · ждёт тред · контекст 80% · очередь 0');
  expect(russian).toContain('IMP · завершил работу · контекст 80% · очередь 0');
});

it('keeps queue guidance, oldest known wait and one pending count in the compact feed', () => {
  const facts = projectThreadObservation(snapshot());
  const report = digestFixture().digest!;
  const subject = { subjectRole: 'CRD', queueWarning: 'Avoid additional routine relays.',
    observation: { ...facts, queue: { ...facts.queue, complete: true, visibleQueuedCount: 5, oldestAgeMs: 2300 } } };
  report.sensors[0] = { ...report.sensors[0], id: 'thread-observation', status: 'observed', data: {
    rosterComplete: true, queueThreshold: 4, subjects: [subject],
  } };
  expect(compactDigest(report)).toContain('CRD · completed · context 80% · queue 5 · threshold 4 crossed · oldest wait 2s · Avoid additional routine relays.');
  expect(compactDigest(report, false, 'ru')).toContain('старейшее ожидание 2 с');

  subject.queueWarning = 'A new QUEUE message would be behind 5 pending messages and may be handled late. Avoid additional routine relays. QUEUE for this recipient. STEER requires an observed active turn and an urgent task action.';
  const digest = compactDigest(report);
  expect(digest).toContain(subject.queueWarning);
  expect(digest).toContain('threshold 4 crossed');
  expect(digest).not.toContain('queue 5');
});
