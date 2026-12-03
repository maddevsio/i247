import { EventEmitter } from 'node:events';
import { mkdirSync, renameSync, watch, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import { stringify } from 'yaml';
import { loadConfig, watchConfigChanges, withConfigSnapshot } from '../../src/config/config-file.js';
import { sensorConfigSchema } from '../../src/config/sensor-config.js';
import { desiredScenario, operationalScenario } from '../fixtures/operational-config-fixture.js';

vi.mock('node:fs', async original => ({ ...await original<typeof import('node:fs')>(), watch: vi.fn() }));

const watchers: { directory: string; notify: (event: 'rename' | 'change', filename: string | null) => void; handle: EventEmitter & { close: ReturnType<typeof vi.fn> } }[] = [];
beforeEach(() => {
  watchers.length = 0;
  vi.mocked(watch).mockImplementation((...args: unknown[]) => {
    const handle = Object.assign(new EventEmitter(), { close: vi.fn(), ref: vi.fn(), unref: vi.fn() });
    watchers.push({ directory: args[0] as string, notify: args[2] as typeof watchers[number]['notify'], handle });
    return handle as ReturnType<typeof watch>;
  });
});

function replace(path: string, content: string) {
  writeFileSync(`${path}.new`, content);
  renameSync(`${path}.new`, path);
}

it('rereads atomic YAML and parameter file replacements outside the command snapshot', () => {
  const { config, file, store } = operationalScenario();
  const wake = vi.fn();
  const changes = watchConfigChanges(file, wake);
  onTestFinished(changes.close);
  withConfigSnapshot(() => {
    expect(loadConfig(file).sensors?.board?.timeoutMs).toBeUndefined();
    expect(changes.dirty).toBe(true);
    expect(changes.read().sensors?.board?.timeoutMs).toBeUndefined();
    watchers[0].notify('rename', 'unrelated.json');
    expect(changes.dirty).toBe(false);
    expect(wake).not.toHaveBeenCalled();

    const settings = sensorConfigSchema.parse({ timeoutMs: 2800 });
    replace(file, stringify({ ...config, sensors: { board: settings } }));
    watchers[0].notify('rename', basename(file));
    expect(changes.dirty).toBe(true);
    expect(changes.read().sensors?.board.timeoutMs).toBe(2800);
    expect(loadConfig(file).sensors?.board?.timeoutMs).toBeUndefined();

    replace(store, 'sensors.board.timeoutMs: 400\n');
    watchers.at(-1)!.notify('rename', basename(store));
    expect(changes.dirty).toBe(true);
    const updated = changes.read();
    expect(updated.sensors?.board.timeoutMs).toBe(400);
    expect(wake).toHaveBeenCalledTimes(2);
  });
});

it('keeps watching a newly selected override through validation failure and directory creation', () => {
  const { config, file, temp } = desiredScenario();
  const directory = join(temp.path, 'local');
  const path = join(directory, 'parameters.yaml');
  const changes = watchConfigChanges(file, vi.fn());
  onTestFinished(changes.close);
  expect(changes.read().operational).toBeUndefined();
  const board = sensorConfigSchema.parse({ timeoutMs: 1000 });
  replace(file, stringify({ ...config, operational: { driver: 'file', path }, sensors: { board } }));
  watchers[0].notify('change', null);
  expect(changes.read().operational).toEqual({ driver: 'file', path });
  expect(watchers.at(-1)!.directory).toBe(temp.path);
  mkdirSync(directory);
  replace(path, 'sensors.board.timeoutMs: 0\n');
  watchers.at(-1)!.notify('rename', basename(directory));
  expect(() => changes.read()).toThrow('sensors.board.timeoutMs');
  expect(watchers.at(-1)!.directory).toBe(directory);
  replace(path, 'sensors.board.timeoutMs: 500\n');
  watchers.at(-1)!.notify('rename', basename(path));
  expect(changes.dirty).toBe(true);
  expect(changes.read().sensors?.board.timeoutMs).toBe(500);
});

it('rearms the YAML watch when fs reports an error and closes the active watches', () => {
  const { file } = operationalScenario();
  const changes = watchConfigChanges(file, vi.fn());
  changes.read();
  const store = watchers[1].handle;
  store.emit('error', new Error('watch unavailable'));
  expect(store.close).toHaveBeenCalledOnce();
  const previous = watchers[0].handle;
  previous.emit('error', new Error('watch unavailable'));
  expect(previous.close).toHaveBeenCalledOnce();
  expect(changes.dirty).toBe(true);
  changes.read();
  const active = watchers.slice(-2);
  changes.close();
  active.forEach(({ handle }) => expect(handle.close).toHaveBeenCalledOnce());
});
