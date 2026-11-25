import { afterEach, expect, it, vi } from 'vitest';
import { execFile, execFileSync } from 'node:child_process';
import { sense, renderSense } from '../../../src/sensors/sense.js';
import { changeLocalFinding } from '../../../src/findings/local-service.js';
import { telemetrySensors } from '../../../src/sensors/telemetry-sensors.js';
import { stateInstallation } from '../../fixtures/configuration/state-installation.js';
import { sensorConfigSchema } from '../../../src/config/sensor-config.js';
import { renameRoles } from '../../fixtures/role-capability-fixture.js';
import { mockMetadata } from '../../fixtures/runtime/thread-metadata.js';
import { snapshot } from './fixtures.js';

vi.mock('node:child_process', () => ({ execFile: vi.fn(), execFileSync: vi.fn() }));
afterEach(() => { vi.resetAllMocks(); vi.useRealTimers(); });

function installation() {
  const setup = stateInstallation();
  renameRoles(setup.config, { coordinator: 'planner', supervisor: 'observer' });
  setup.config.sensors = { 'thread-observation': sensorConfigSchema.parse({ audience: ['planner', 'observer'] }) };
  setup.config.scheduling = { command: ['/portable/t3'], threads: {}, schedules: {}, alias: '[test]' };
  return setup;
}

function registeredInstallation(threadId: string, source: string) {
  const setup = installation(); setup.store.initialize();
  setup.store.update((state, save) => {
    state!.bindings.planner = { threadId, status: 'registered', source, observedAt: '2030-01-01T12:00:00Z' };
    save(state!);
  });
  return setup;
}

  it('reads pin over runtime binding through sense and preserves state plus unknown capabilities', async () => {
    const setup = registeredInstallation('registered-thread', 'controlled host receipt');
    setup.config.scheduling!.threads.planner = 'pin-thread';
    const original = setup.store.read();
    vi.useFakeTimers().setSystemTime(new Date('2030-01-01T12:00:00Z'));
    mockMetadata(execFile, () => JSON.stringify({ thread: {
      ...snapshot().runtime!.thread, threadId: 'pin-thread', pendingRequestCount: 9,
      updatedAt: '2000-01-01T00:00:00Z' }, messages: [] }));
    const report = await sense(setup.config, setup.config.id, 'thread-observation', 'observer');
    const data = report.sensors[0].data!;
    expect(data).toMatchObject({ status: 'partial', subjectRole: 'planner',
      binding: { threadId: 'pin-thread', provenance: 'config-pin', mismatch: true, liveness: 'unknown' },
      observation: { context: { usedTokens: null }, queue: { visibleQueuedCount: null,
        runtime: { pendingRuntimeRequests: 9, execution: 'runtime-request-wait-unclassified', observedAt: '2030-01-01T12:00:00.000Z' } } } });
    if (!('brief' in data) || typeof data.brief !== 'string') throw new Error('Expected the owning observation brief');
    expect(data.brief).toContain('planner/planner (config-pin)');
    expect(data.brief).toContain('Queue visible=unknown');
    expect(report.sensors[0].actNow).toBeNull();
    const human = renderSense(report);
    for (const detail of ['partial:', 'binding=config-pin', 'mismatch=true', 'liveness=unknown',
      'receipt=2030-01-01T12:00:00.000Z', 'freshness=fresh-by-age', 'Queue visible=unknown', 'approvals=unknown', 'act-now=unknown']) {
      expect(human).toContain(detail);
    }
    setup.config.sensors!['thread-observation'].thresholds = [{ path: 'observation.queue.runtime.pendingRuntimeRequests', above: 8 }];
    const crossing = await sense(setup.config, setup.config.id, 'thread-observation', 'observer');
    expect(crossing.sensors[0].actNow).toBe(true);
    expect(renderSense(crossing)).toContain('act-now=yes');
    expect(setup.store.read()).toEqual(original);
    expect(vi.mocked(execFile).mock.calls[0][1]).toEqual(['thread', 'show', 'pin-thread', '--messages', '0', '--json']);
    expect((await sense(setup.config, setup.config.id, 'thread-observation', 'worker')).sensors).toEqual([]);
    expect(execFile).toHaveBeenCalledTimes(2);
  });
  it('excludes the sensor by default and renders unresolved binding without claiming health', async () => {
    const setup = installation(); delete setup.config.sensors;
    expect((await sense(setup.config, setup.config.id, 'thread-observation')).sensors).toEqual([]);
    setup.config.sensors = { 'thread-observation': sensorConfigSchema.parse({ audience: ['planner', 'observer'] }) };
    const report = await sense(setup.config, setup.config.id, 'thread-observation', 'observer');
    const human = renderSense(report);
    expect(human).toContain('unknown;');
    expect(human).toContain('binding=unresolved');
    expect(human).toContain('state bind --key planner');
    expect(human).toContain('act-now=unknown');
    expect(execFile).not.toHaveBeenCalled();
    setup.config.sensors['thread-observation'].audience = [];
    expect(renderSense(await sense(setup.config, setup.config.id, 'thread-observation'))).toContain('binding=unknown');
  });
  it('keeps command output without an owning brief unknown', async () => {
    const setup = installation();
    setup.config.sensors!['thread-observation'].command = ['/controlled-json-source'];
    vi.mocked(execFileSync).mockReturnValue('{}');
    expect(renderSense(await sense(setup.config, setup.config.id, 'thread-observation')))
      .toContain('unknown; observation brief unavailable');
  });
  it('uses runtime binding without creating bindings or state', async () => {
    const setup = registeredInstallation('runtime-thread', 'host receipt');
    mockMetadata(execFile, () => JSON.stringify({ thread: { ...snapshot().runtime!.thread, threadId: 'runtime-thread' } }));
    expect(await telemetrySensors['thread-observation'].read(setup.config, setup.config.id)).toMatchObject({
      binding: { provenance: 'runtime-registered', mismatch: false }, observation: { acquisition: 'thread-metadata-only' } });
  });
  it.each(['unconfigured', 'disabled', 'empty-audience', 'missing-binding', 'missing-command'])(
    'does not execute or register for %s', async condition => {
      const setup = condition === 'missing-command' ? registeredInstallation('pin-thread', 'host receipt') : installation();
      if (condition === 'unconfigured') delete setup.config.sensors;
      if (condition === 'disabled') setup.config.sensors!['thread-observation'].enabled = false;
      if (condition === 'empty-audience') setup.config.sensors!['thread-observation'].audience = [];
      if (condition === 'missing-command') {
        delete setup.config.scheduling;
      }
      expect(JSON.stringify(await telemetrySensors['thread-observation'].read(setup.config, setup.config.id))).toContain('unknown');
      expect(execFile).not.toHaveBeenCalled();
      if (condition !== 'missing-command') expect(setup.store.read()).toBeUndefined();
    });

it('renders a fresh finding from the actual local inventory without marking it stale', async () => {
  const setup = installation(); setup.store.initialize();
  vi.useFakeTimers().setSystemTime(new Date('2030-01-01T12:00:00Z'));
  const record = changeLocalFinding(setup.config, { role: 'planner', session: 'actual',
    operation: 'create', class: 'race', title: 'Fresh finding' }, 'Observed fresh failure', Date.now());
  setup.config.sensors = { 'local-findings': sensorConfigSchema.parse({}) };
  const human = renderSense(await sense(setup.config, setup.config.id, 'local-findings'));
  expect(human).toContain('local-findings: observed; unresolved=1 repeated=0 stale=0');
  expect(human).toContain(`top: ${record.id}`);
  expect(human).not.toContain(`${record.id} stale`);
});

it('keeps an unknown action assessment distinct from an observed generic measurement', async () => {
  const setup = installation();
  setup.config.sensors = { measurement: sensorConfigSchema.parse({ command: ['/controlled-measurement'] }) };
  vi.mocked(execFileSync).mockReturnValue(JSON.stringify({ reading: 2, observedAt: '2030-01-01T12:00:00Z' }));
  const report = await sense(setup.config, setup.config.id, 'measurement');
  report.sensors[0].actNow = null;
  expect(renderSense(report)).toBe('measurement: reading=2 · act-now=unknown\n');
  expect(renderSense(report)).not.toContain('act-now=no');
});
