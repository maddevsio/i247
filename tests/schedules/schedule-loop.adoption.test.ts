import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { stringify } from 'yaml';
import { loadConfig } from '../../src/config/config-file.js';
import { schedulingSchema } from '../../src/config/schedule-config.js';
import { sensorConfigSchema } from '../../src/config/sensor-config.js';
import { registerBinding } from '../../src/config/state/bindings.js';
import { desiredRevision } from '../../src/config/state/config-adoption.js';
import { loopSchedules } from '../../src/schedules/schedule-loop.js';
import { scheduleStatus } from '../../src/schedules/schedule-observations.js';
import * as sensing from '../../src/sensors/sense.js';
import { scheduleInstallation } from '../fixtures/schedule-fixture.js';

function replace(path: string, data: string) {
  const draft = path + '.next';
  writeFileSync(draft, data);
  renameSync(draft, path);
}

function installation() {
  const s = scheduleInstallation();
  const overlay = join(s.temp.path, 'parameters.yaml');
  s.config.operational = { driver: 'file', path: overlay };
  s.config.sensors = { local: sensorConfigSchema.parse({
    command: [process.execPath, '-e', 'console.log("{\\"load\\":1}")'],
    timeoutMs: 2000, thresholds: [{ path: 'load', above: 2 }],
  }) };
  s.config.scheduling = schedulingSchema.parse({ command: ['no-dispatch-expected'], schedules: {
    readings: { backend: 'i247', owner: 'coordinator', audience: ['supervisor'],
      timing: { kind: 'interval', intervalSeconds: 1 }, contents: { kind: 'sensors', sensors: ['local'], condition: 'threshold' } },
  } });
  registerBinding(s.config, 'coordinator', 'controlled-crd', 'Read-back coordinator');
  registerBinding(s.config, 'supervisor', 'controlled-sup', 'Read-back supervisor');
  replace(s.file, stringify(s.config));
  return { ...s, overlay };
}

type Pass = Parameters<Parameters<typeof loopSchedules>[2]>[0];

it('adopts atomic YAML and overlay replacements under one lease and keeps the last accepted pass on rejection', async () => {
  const s = installation();
  const clock = vi.spyOn(Date, 'now');
  const diagnostics = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  onTestFinished(() => { clock.mockRestore(); diagnostics.mockRestore(); });
  const startup = loadConfig(s.file);
  let time = Date.now();
  let report!: (result: Pass) => void;
  function nextPass(action: () => void) {
    clock.mockReturnValue(time += 1000);
    return new Promise<Pass>(resolve => { report = resolve; action(); });
  }
  const first = nextPass(() => {});
  const running = loopSchedules(startup, 'consumer', result => report(result), 120, false, s.file);
  const owner = join(startup.root, '.state', 'schedule.lock', 'owner.json');
  const receipt = () => s.store.read()!.configuration.accepted['schedule-loop'];
  try {
    expect((await first).messages).toEqual([]);
    expect(receipt()).toBe(desiredRevision(startup));
    const token = readFileSync(owner, 'utf8');

    s.config.sensors!.local.timeoutMs = 1600;
    expect((await nextPass(() => replace(s.file, stringify(s.config)))).messages).toEqual([]);
    const yamlRevision = desiredRevision(loadConfig(s.file));
    expect(receipt()).toBe(yamlRevision);

    expect((await nextPass(() => replace(s.overlay, 'sensors.local.timeoutMs: 0\n'))).messages).toEqual([]);
    expect(receipt()).toBe(yamlRevision);
    expect(diagnostics).toHaveBeenCalledWith(expect.stringContaining('keeping last valid configuration'));

    expect((await nextPass(() => {
      replace(s.overlay, 'sensors.local.timeoutMs: 1200\n');
      expect(scheduleStatus(loadConfig(s.file)).schedules[0].status).toBe('pending');
    })).messages).toEqual([]);
    const adopted = desiredRevision(loadConfig(s.file));
    expect(receipt()).toBe(adopted);
    expect(adopted).not.toBe(yamlRevision);
    const reading = scheduleStatus(loadConfig(s.file)).schedules[0];
    expect(reading.status).toBe('active');
    expect(reading.observations[0].acceptedRevision).toBe(reading.expectedRevision);
    expect(readFileSync(owner, 'utf8')).toBe(token);
  } finally { process.emit('SIGTERM'); await running; }
});

it('keeps an in-flight pass on its snapshot when YAML is replaced during acquisition', async () => {
  const s = installation();
  const startup = loadConfig(s.file);
  const now = Date.now();
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
  let begin!: () => void;
  let resume!: () => void;
  const acquired = new Promise<void>(resolve => { begin = resolve; });
  const paused = new Promise<void>(resolve => { resume = resolve; });
  const read = sensing.sense;
  const observe = vi.spyOn(sensing, 'sense').mockImplementationOnce(async (...args) => {
    begin();
    await paused;
    return read(...args);
  });
  const passes: unknown[] = [];
  const running = loopSchedules(startup, 'consumer', result => {
    const state = s.store.read()!;
    passes.push({ revision: state.configuration.accepted['schedule-loop'], messages: result.messages,
      timing: Object.values(state.schedules!)[0].timing });
    if (passes.length === 2) process.emit('SIGTERM');
  }, 120, false, s.file);
  try {
    await acquired;
    s.config.scheduling!.schedules.readings.timing = { kind: 'interval', intervalSeconds: 2 };
    replace(s.file, stringify(s.config));
    const wanted = desiredRevision(loadConfig(s.file));
    expect(s.store.read()!.configuration.accepted['schedule-loop']).toBeUndefined();
    clock.mockReturnValue(now + 2000);
    resume();
    await running;
    expect(passes).toEqual([
      { revision: desiredRevision(startup), messages: [], timing: { kind: 'interval', intervalSeconds: 1 } },
      { revision: wanted, messages: [], timing: { kind: 'interval', intervalSeconds: 2 } },
    ]);
  } finally {
    resume();
    process.emit('SIGTERM');
    await running;
    observe.mockRestore();
    clock.mockRestore();
  }
});
