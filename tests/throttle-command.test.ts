import { writeFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as board from '../src/board.js';
import { runCli } from '../src/cli.js';
import { throttleScenario } from './throttle-fixture.js';

let scenario: ReturnType<typeof throttleScenario>;
let path: string;
let config: ReturnType<typeof throttleScenario>['config'];
beforeEach(() => {
  scenario = throttleScenario(4); path = scenario.directory + '/config.json';
  config = scenario.config;
  writeFileSync(path, JSON.stringify(config));
  vi.spyOn(board, 'projectBoard').mockReturnValue({ version: 1, kind: 'board', project: 'example', repository: 'owner/repo', tasks: [], findings: [], actionable: [] });
});
afterEach(() => { scenario.close(); });

it('surfaces identical stop state in board, coordinator briefing and capacity JSON and text', async () => {
  for (const command of ['board', 'briefing', 'capacity']) {
    const selector = command === 'board' ? [] : command === 'briefing' ? ['--role', 'coordinator'] : ['--role', 'observer', '--session', 'observer'];
    const output: string[] = [];
    for (const format of ['json', 'text']) {
      await runCli([command, '--config', path, '--project', 'example', ...selector, '--format', format], value => output.push(value));
    }
    const status = JSON.parse(output[0]);
    const state = command === 'briefing' ? status.board.throttling : command === 'capacity' ? status.throttling.example : status.throttling;
    expect(state.mode).toBe('stop'); expect(state.reasons).toHaveLength(3);
    expect(output[1]).toContain('throttled: codex/300');
    expect(output[1]).toContain('stop, until 2026-11-13T01:00:00Z');
    if (command === 'briefing') expect(output[1]).toContain('Report throttle state changes to the configured supervisor');
  }
  expect(scenario.collect).toHaveBeenCalledTimes(6);
});

it('keeps the disabled CLI synchronous, avoids quota collection for specialist briefing, and enforces capacity role', async () => {
  const output: string[] = [];
  runCli(['briefing', '--config', path, '--project', 'example', '--role', 'implementer'], value => output.push(value));
  expect(scenario.collect).not.toHaveBeenCalled();
  expect(output[0]).toContain('briefing');
  expect(() => runCli(['capacity', '--config', path, '--role', 'implementer', '--session', 'worker'], vi.fn())).toThrow('Forbidden: capacity.snapshot');
  expect(() => runCli(['board', '--config', path, '--project', 'example', '--role', 'coordinator'], vi.fn())).toThrow('board requires');
  expect(() => runCli(['board'], vi.fn())).toThrow('board requires');
  for (const selectors of [[], ['--role', 'observer']]) {
    expect(() => runCli(['capacity', '--config', path, ...selectors], vi.fn())).toThrow('capacity requires');
  }
  delete config.projects.example.capacity.throttle; writeFileSync(path, JSON.stringify(config));
  expect(runCli(['board', '--config', path, '--project', 'example'], vi.fn())).toBeUndefined();
  expect(scenario.collect).not.toHaveBeenCalled();
});
