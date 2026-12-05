import { execFileSync } from 'node:child_process';
import { schedulerLockState } from '../../src/schedules/schedule-ownership.js';
import { EventEmitter, once } from 'node:events';
import { mkdirSync, statSync, renameSync, watch, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { stringify } from 'yaml';
import { runCli } from '../../src/cli/cli.js';
import { loadConfig } from '../../src/config/config-file.js';
import { selectedConfigSource } from '../../src/config/config-source.js';
import { schedulingSchema } from '../../src/config/schedule-config.js';
import { sensorConfigSchema } from '../../src/config/sensor-config.js';
import { registerBinding } from '../../src/config/state/bindings.js';
import { desiredRevision } from '../../src/config/state/config-adoption.js';
import { loopSchedules } from '../../src/schedules/schedule-loop.js';
import { scheduleStatus } from '../../src/schedules/schedule-observations.js';
import * as sensing from '../../src/sensors/sense.js';
import { scheduleInstallation } from '../fixtures/schedule-fixture.js';

vi.mock('node:fs', { spy: true });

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
  const owner = join(startup.root, '.state', 'schedule-loop.lock');
  const receipt = () => s.store.read()!.configuration.accepted['schedule-loop'];
  try {
    expect((await first).messages).toEqual([]);
    expect(receipt()).toBe(desiredRevision(startup));
    const token = statSync(owner).ino;

    const directory = s.config.state.directory;
    s.config.state.directory = join(s.temp.path, 'other-managed-state');
    mkdirSync(s.config.state.directory);
    expect((await nextPass(() => replace(s.file, stringify(s.config)))).messages).toEqual([]);
    expect(loadConfig(s.file).state.directory).toBe(s.config.state.directory);
    expect(receipt()).toBe(desiredRevision(startup));
    expect(diagnostics).toHaveBeenCalledWith(expect.stringContaining('Project, managed state and scheduling must remain valid'));
    s.config.state.directory = directory;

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
    expect(statSync(owner).ino).toBe(token);

    const stopped = await nextPass(() => {
      s.store.update((state, save) => { state!.stop = { active: true, source: 'Controlled OWNER STOP' }; save(state!); });
      replace(s.overlay, 'sensors.local.timeoutMs: 1100\n');
    });
    expect(stopped).toMatchObject({ stopped: { active: true }, messages: [] });
    expect(desiredRevision(loadConfig(s.file))).not.toBe(adopted);
    expect(receipt()).toBe(adopted);
    expect(statSync(owner).ino).toBe(token);
  } finally { process.emit('SIGTERM'); await running; }
});

function alternateSelector(path: string) {
  execFileSync('git', ['init', '-q', path]);
  writeFileSync(join(path, 'project', '.gitignore'), '/.state/\n');
  const alternate = join(path, 'external');
  const marker = join(path, '.git', 'worktrees', 'external');
  mkdirSync(alternate);
  mkdirSync(marker, { recursive: true });
  writeFileSync(join(alternate, '.git'), `gitdir: ${marker}\n`);
  writeFileSync(join(marker, 'commondir'), '../..\n');
  return join(alternate, 'config.yaml');
}

it('watches the original CLI selector and closes its watches and lease after a report error', async () => {
  const s = installation();
  const selector = alternateSelector(s.temp.path);
  replace(selector, stringify(s.config));
  const selected = loadConfig(selector);
  expect(selectedConfigSource(selected)).toBe(s.file);
  expect(scheduleStatus(selected).loop).toMatchObject({ command: `i247 schedule loop --config '${selector}'` });
  expect(scheduleStatus(structuredClone(selected)).loop).toMatchObject({ command: `i247 schedule loop` });
  const watchers = vi.mocked(watch);
  watchers.mockClear();
  const closed: Promise<unknown>[] = [];
  const now = Date.now();
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
  const diagnostics = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  const output = vi.fn();
  const report = (message: string) => {
    for (const result of watchers.mock.results.slice(closed.length)) {
      const watcher: unknown = result.value;
      if (!(watcher instanceof EventEmitter)) throw new Error('Missing configuration watcher');
      closed.push(once(watcher, 'close'));
    }
    output(message);
    if (output.mock.calls.length === 1) {
      s.config.scheduling!.schedules.readings.timing = { kind: 'interval', intervalSeconds: 2 };
      clock.mockReturnValue(now + 2000);
      replace(selector, stringify(s.config));
      return;
    }
    process.emit('SIGTERM');
    throw new Error('controlled output failure');
  };
  try {
    await runCli(['schedule', 'loop', '--config', selector, '--tick-seconds', '120', '--format', 'json'], report);
    await Promise.all(closed);
    expect(output).toHaveBeenCalledTimes(2);
    expect(closed).toHaveLength(3);
    expect(diagnostics).toHaveBeenCalledWith(expect.stringContaining('controlled output failure'));
    expect(s.store.read()!.configuration.accepted['schedule-loop']).toBe(desiredRevision(loadConfig(selector)));
    expect(desiredRevision(loadConfig(s.file))).not.toBe(desiredRevision(loadConfig(selector)));
    expect(schedulerLockState(s.config)).toBe('free');
    expect(s.store.read()!.guards['schedule-loop']).toBeUndefined();
  } finally {
    process.emit('SIGTERM');
    clock.mockRestore();
    diagnostics.mockRestore();
  }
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
  const watchers = vi.mocked(watch);
  watchers.mockClear();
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
    const yamlWatcher: unknown = watchers.mock.results[0].value;
    if (!(yamlWatcher instanceof EventEmitter)) throw new Error('Missing configuration watcher');
    const changed = new Promise<void>(resolve => {
      const onChange = (_: string, filename: string | Buffer | null) => {
        if (filename !== basename(s.file)) return;
        yamlWatcher.off('change', onChange);
        resolve();
      };
      yamlWatcher.on('change', onChange);
    });
    s.config.scheduling!.schedules.readings.timing = { kind: 'interval', intervalSeconds: 2 };
    replace(s.file, stringify(s.config));
    await changed;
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
