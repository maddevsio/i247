import { mockMetadata } from '../fixtures/runtime/thread-metadata.js';
import { afterEach, expect, it, vi } from 'vitest';
import { execFile } from 'node:child_process';
import { stateInstallation } from '../fixtures/configuration/state-installation.js';
import { registerBinding } from '../../src/config/state/bindings.js';
import { sensorConfigSchema, type SensorConfig } from '../../src/config/sensor-config.js';
import { sense, renderSense } from '../../src/sensors/sense.js';
import { compactDigest } from '../../src/notifications/compact-digest.js';
import { scheduleComparison } from '../../src/schedules/schedule-comparison.js';
import { projectThreadObservation } from '../../src/sensors/thread-observation/observation.js';
import { snapshot } from '../sensors/thread-observation/fixtures.js';

vi.mock('node:child_process', () => ({ execFile: vi.fn() }));
afterEach(() => { vi.resetAllMocks(); vi.useRealTimers(); });

async function report(thresholds: SensorConfig['thresholds'] = [], pendingRequestCount = 0) {
  const setup = stateInstallation();
  setup.config.sensors = { 'thread-observation': sensorConfigSchema.parse({ audience: ['coordinator', setup.config.topology.entrypoint], thresholds }) };
  const role = 'coordinator';
  setup.store.initialize(); registerBinding(setup.config, role, 'thread-A', 'controlled receipt');
  setup.config.scheduling = { command: ['/controlled-cli'], threads: { [role]: 'thread-A' }, schedules: {}, alias: '[test]' };
  mockMetadata(execFile, () => JSON.stringify({ thread: { ...snapshot().runtime!.thread, pendingRequestCount } }));
  return sense(setup.config, setup.config.id, 'thread-observation');
}

it('ignores receipt timestamps in automatic prose while preserving full dated status', async () => {
  vi.useFakeTimers().setSystemTime(new Date('2030-01-01T12:00:00Z'));
  const first = await report();
  vi.setSystemTime(new Date('2030-01-01T12:01:00Z'));
  const second = await report();
  expect(compactDigest(first)).toBe(compactDigest(second));
  expect(scheduleComparison(first, undefined, 0, 1000).data).toBe(scheduleComparison(second, undefined, 60000, 1000).data);
  expect(renderSense(second)).toContain('2030-01-01T12:01:00.000Z');
});

it('preserves context/queue fidelity and thresholds without comparing clock-derived ages', async () => {
  const current = await report();
  const data = current.sensors[0].data as unknown as { subjects: Array<{ observation?: unknown }> };
  const input = snapshot();
  data.subjects[0].observation = projectThreadObservation(input);
  const original = scheduleComparison(current, undefined, 0, 1000).data;
  input.now = '2030-01-01T12:00:01Z';
  data.subjects[0].observation = projectThreadObservation(input);
  expect(scheduleComparison(current, undefined, 0, 1000).data).toBe(original);
  input.runtime = null;
  data.subjects[0].observation = projectThreadObservation(input);
  expect(scheduleComparison(current, undefined, 0, 1000).data).not.toBe(original);
  const runtimeUnknown = scheduleComparison(current, undefined, 0, 1000).data;
  input.context!.turns[0].payload.tokenUsage.usedTokens = 90;
  data.subjects[0].observation = projectThreadObservation(input);
  expect(scheduleComparison(current, undefined, 0, 1000).data).toBe(runtimeUnknown);
  current.sensors[0].actNow = true;
  current.sensors[0].thresholds = [{ path: 'subjects.0.observation.context.actionableFillRatio', above: 0.85, value: 0.9 }];
  expect(compactDigest(current)).toContain('configured thread threshold crossed');
});

it('compares meaningful source, route, status and owning fact changes', async () => {
  const baseline = await report();
  const compare = (value: typeof baseline) => scheduleComparison(value, undefined, 0, 1000).data;
  const original = compare(baseline);
  for (const change of ['source', 'route', 'status', 'count', 'threshold']) {
    const next = structuredClone(baseline);
    const data = next.sensors[0].data as unknown as { audience: string[]; status: string; subjects: Array<{
      binding: { threadId: string }; observation?: { acquisition: string; queue: { runtime: { pendingRuntimeRequests: number } } };
    }> };
    if (change === 'source') data.subjects[0].observation!.acquisition = 'thread-metadata-unavailable';
    if (change === 'route') data.audience = ['another-role'];
    if (change === 'status') data.status = 'unknown';
    if (change === 'count') data.subjects[0].observation!.queue.runtime.pendingRuntimeRequests = 5;
    if (change === 'threshold') next.sensors[0].actNow = true;
    expect(compare(next)).not.toBe(original);
  }
  baseline.sensors[0].data = null;
  expect(compare(baseline)).not.toBe(original);
  baseline.sensors[0].data = {};
  expect(compare(baseline)).not.toBe(original);
});

it('detects changes to a crossed threshold even while the same observed count stays actionable', async () => {
  const path = 'observation.queue.runtime.pendingRuntimeRequests';
  const original = await report([{ path, above: 0 }], 2);
  const revised = await report([{ path, above: 1 }], 2);
  expect(original.sensors[0].thresholds).toEqual([{ path, above: 0, value: 2 }]);
  expect(revised.sensors[0].thresholds).toEqual([{ path, above: 1, value: 2 }]);
  expect(original.sensors[0].actNow).toBe(true);
  expect(compactDigest(original)).toContain('coordinator: 2 pending runtime requests');
  expect(revised.sensors[0].actNow).toBe(true);
  const compare = (value: typeof original) => scheduleComparison(value, undefined, 0, 1000).data;
  expect(compare(original)).not.toBe(compare(revised));
  expect(compare(original)).toContain(JSON.stringify({ path, above: 0 }));
});

it('keeps per-turn receipt changes quiet while preserving execution changes and the original observations', async () => {
  const current = await report();
  const data = current.sensors[0].data as unknown as { subjects: Array<{ observation: ReturnType<typeof projectThreadObservation> }> };
  const input = snapshot();
  Object.assign(input.runtime!.thread, { activeRunId: 'run-A', latestRunId: 'run-A', status: 'running' });
  data.subjects[0].observation = projectThreadObservation(input);
  const original = structuredClone(current);
  const first = scheduleComparison(current, undefined, 0, 1000).data;
  const next = structuredClone(current);
  const nextData = next.sensors[0].data as unknown as typeof data;
  const observation = nextData.subjects[0].observation;
  Object.assign(observation.context, { providerTurnId: 'turn-B', nativeTurnId: 'native-turn-B', attemptId: 'attempt-B', rootNodeId: 'root-B', runId: 'run-B' });
  Object.assign(observation.queue.runtime!, { activeRunId: 'run-B', latestRunId: 'run-B' });
  const nextOriginal = structuredClone(next);
  expect(compactDigest(next)).toBe(compactDigest(current));
  expect(scheduleComparison(next, undefined, 0, 1000).data).toBe(first);
  expect(current).toEqual(original);
  expect(next).toEqual(nextOriginal);
  Object.assign(input.runtime!.thread, { activeRunId: null, status: 'completed' });
  nextData.subjects[0].observation = projectThreadObservation(input);
  expect(scheduleComparison(next, undefined, 0, 1000).data).not.toBe(first);
});
