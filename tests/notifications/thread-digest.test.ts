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
  expect(rendered('ru')).toContain('очередь не менее 1 · проверить, меняет ли очередь текущую работу');
  input.queue!.pages.push({ items: [{ queuedRunId: 'next' }], nextCursor: null });
  expect(rendered('en')).toContain('IMP #778 · running · context 80% · queue 2 · check whether queued messages change the current work');
  input.runtime!.thread.activeRunId = null;
  input.runtime!.thread.pendingBackgroundTasks = [{ taskId: 'background', kind: 'worker' }];
  input.queue = null;
  expect(rendered('ru')).toContain('ждёт фоновые операции (1) · контекст 80% · очередь не измерена');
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
});
