import { localInventory } from '../../src/findings/local-service.js';
import * as input from '../../src/cli/cli-input.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { expect, it, vi } from 'vitest';
import { showSense } from '../../src/sensors/sense-cli.js';
import * as files from 'node:fs';
import { configuration } from '../fixtures/config-fixture.js';

it('accepts CLI selectors and renders text and JSON through the registered command', async () => {
  const { runCli } = await import('../../src/cli/cli.js');
  const directory = temporaryDirectory('sense-cli-');
  const path = directory.path + '/factory.json';
  const config = configuration();
  config.sensors = { custom: { enabled: true, waitingMinutes: 20, audience: [], thresholds: [], command: [process.execPath, '-e', 'console.log("{\\"value\\":2}")'] } };
  files.writeFileSync(path, JSON.stringify(config));
  try {
    for (const format of ['text', 'json']) {
      const write = vi.fn();
      await runCli(['sense', '--config', path, '--project', 'example', '--sensor', 'custom', '--format', format], write);
      expect(write.mock.calls[0][0]).toContain(format === 'json' ? '"actNow": false' : 'custom: value=2 · act-now=no');
    }
    await expect(showSense(input.cliInput(['sense'], vi.fn()))).rejects.toThrow('sense requires config and project');
  } finally { directory.remove(); }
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
    const write = vi.fn();
    await showBoard(input.cliInput(['board', '--config', 'fixture', '--project', 'example'], write));
    expect(write.mock.calls.at(-1)![0]).not.toContain('ACT NOW');
    config.sensors.board.thresholds[0].above = -1;
    await showBoard(input.cliInput(['board', '--config', 'fixture', '--project', 'example'], write));
    expect(write.mock.calls.at(-1)![0]).toContain('ACT NOW · board: tasks=0 > -1');
    board.mockClear();
    for (const role of ['implementer', 'reviewer']) {
      await showBriefing(input.cliInput(['briefing', '--config', 'fixture', '--project', 'example', '--role', role, '--section', 'all'], write));
      expect(write.mock.calls.at(-1)![0]).not.toContain('ACT NOW · board');
    }
    await showBriefing(input.cliInput(['briefing', '--config', 'fixture', '--project', 'example', '--role', 'implementer', '--section', 'sensorAlerts'], write));
    expect(JSON.parse(write.mock.calls.at(-1)![0])).toEqual([]);
    expect(board).not.toHaveBeenCalled();
    config.sensors.board.enabled = false;
    expect(showBoard(input.cliInput(['board', '--config', 'fixture', '--project', 'example'], write))).toBeUndefined();
    config.sensors.board.enabled = true;
    config.sensors.board.thresholds = [];
    expect(showBoard(input.cliInput(['board', '--config', 'fixture', '--project', 'example'], write))).toBeUndefined();
  } finally { vi.restoreAllMocks(); state.remove(); }
});
