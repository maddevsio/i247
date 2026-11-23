import { localInventory } from '../../src/findings/local-service.js';
import { execFile } from 'node:child_process';
import { selectedCliInput } from '../fixtures/input/selected-cli.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { expect, it, vi } from 'vitest';
import { showSense } from '../../src/sensors/sense-cli.js';
import * as files from 'node:fs';
import { configuration } from '../fixtures/config-fixture.js';
import { sensorConfigSchema } from '../../src/config/sensor-config.js';
import { builtinSensors } from '../../src/sensors/builtin-sensors.js';

vi.mock('node:child_process', { spy: true });

it('accepts CLI selectors and renders text and JSON through the registered command', async () => {
  const { runCli } = await import('../../src/cli/cli.js');
  const directory = temporaryDirectory('sense-cli-');
  const path = directory.path + '/factory.json';
  const config = configuration();
  config.sensors = { custom: { enabled: true, waitingMinutes: 20, audience: [], thresholds: [], command: [process.execPath, '-e', 'console.log("{\\"value\\":2}")'] } };
  files.writeFileSync(path, JSON.stringify(config));
  try {
    for (const format of ['text', 'json']) {
      const write = vi.fn<(text: string) => void>();
      await runCli(['sense', '--config', path, '--sensor', 'custom', '--format', format], write);
      expect(write.mock.calls[0][0]).toContain(format === 'json' ? '"actNow": false' : 'custom: value=2 · act-now=no');
    }
    await expect(showSense(selectedCliInput(['sense'], vi.fn()))).rejects.toThrow('sense requires config and project');
  } finally { directory.remove(); }
});

it('bounds a targeted built-in read from the public sense command', async () => {
  const directory = temporaryDirectory('sense-targeted-deadline-');
  const path = directory.path + '/factory.json';
  const config = configuration();
  config.sensors = { 'host-load': sensorConfigSchema.parse({ timeoutMs: 5, thresholds: [{ path: 'load5', above: 1 }] }) };
  files.writeFileSync(path, JSON.stringify(config));
  const payload = vi.fn<(payload: string) => void>();
  const child = vi.mocked(execFile).mockClear().mockImplementationOnce((...args: unknown[]) => {
    expect(args[2]).toMatchObject({ timeout: 5 });
    const reply = args[3] as (error: Error, stdout: string, stderr: string) => void;
    reply(Object.assign(new Error('controlled worker deadline'), { killed: true }), '', '');
    return { stdin: { end: payload } } as never;
  });
  const host = vi.spyOn(builtinSensors['host-load'], 'read');
  try {
    const write = vi.fn<(text: string) => void>();
    await showSense(selectedCliInput(['sense', '--config', path,
      '--role', 'supervisor', '--sensor', 'host-load', '--format', 'json'], write));
    expect(JSON.parse(write.mock.lastCall![0])).toMatchObject({ sensors: [{
      id: 'host-load', status: 'pending/slow', reason: 'Observation exceeded its 5 ms deadline', data: null, actNow: null, thresholds: [],
    }] });
    expect(JSON.parse(payload.mock.lastCall![0])).toMatchObject({ sensor: 'host-load', rawShared: true });
    expect(child).toHaveBeenCalledOnce();
    expect(host).not.toHaveBeenCalled();
  } finally { child.mockRestore(); host.mockRestore(); directory.remove(); }
});

it('shows board threshold crossings and skips unselected board acquisition in briefing', async () => {
  const configFile = await import('../../src/config/config-file.js');
  const boardOwner = await import('../../src/board/board.js');
  const { showBoard, showBriefing } = await import('../../src/cli/cli-read.js');
  const config = configuration();
  const state = temporaryDirectory('sense-board-state-');
  config.state.directory = state.path;
  config.sensors = { board: { enabled: true, waitingMinutes: 20, audience: [], thresholds: [{ path: 'tasks', above: 0 }] } };
  vi.spyOn(configFile, 'loadConfig').mockReturnValue(config);
  const board = vi.spyOn(boardOwner, 'projectBoard').mockReturnValue({ version: 1, kind: 'board', project: 'example', repository: 'fixture/repo', openPrs: 0, tasks: [], actionable: [], findings: [], findingState: localInventory(config, Date.now()) });
  try {
    const write = vi.fn<(text: string) => void>();
    await showBoard(selectedCliInput(['board', '--config', 'fixture'], write));
    expect(write.mock.calls.at(-1)![0]).not.toContain('ACT NOW');
    config.sensors.board.thresholds[0].above = -1;
    await showBoard(selectedCliInput(['board', '--config', 'fixture'], write));
    expect(write.mock.calls.at(-1)![0]).toContain('ACT NOW · board: tasks=0 > -1');
    board.mockClear();
    for (const role of ['implementer', 'reviewer']) {
      await showBriefing(selectedCliInput(['briefing', '--config', 'fixture', '--role', role, '--section', 'all'], write));
      expect(write.mock.calls.at(-1)![0]).not.toContain('ACT NOW · board');
    }
    await showBriefing(selectedCliInput(['briefing', '--config', 'fixture', '--role', 'implementer', '--section', 'sensorAlerts'], write));
    expect(JSON.parse(write.mock.calls.at(-1)![0])).toEqual([]);
    expect(board).not.toHaveBeenCalled();
    config.sensors.board.enabled = false;
    expect(showBoard(selectedCliInput(['board', '--config', 'fixture'], write))).toBeUndefined();
    config.sensors.board.enabled = true;
    config.sensors.board.thresholds = [];
    expect(showBoard(selectedCliInput(['board', '--config', 'fixture'], write))).toBeUndefined();
  } finally { vi.restoreAllMocks(); state.remove(); }
});
