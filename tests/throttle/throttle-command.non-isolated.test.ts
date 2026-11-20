import { z } from 'zod';
import { capacityResultSchema } from '../../src/capacity/capacity-schema.js';
import { throttleReasonsSchema } from '../../src/config/throttle-schema.js';
import { localInventory } from '../../src/findings/local-service.js';
import { renderBriefing } from '../../src/bootstrap/render-briefing-compact.js';
import { renderCapacity } from '../../src/capacity/render-capacity.js';
import * as observation from '../../src/pr/pr-observation.js';
import { writeFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as board from '../../src/board/board.js';
import { runCli } from '../../src/cli/cli.js';
import { selectedCliInput as cliInput } from '../fixtures/input/selected-cli.js';
import { withThrottleCommand } from '../../src/throttle/throttle-command.js';
import { throttleScenario, throttleSnapshot } from '../fixtures/throttle-fixture.js';

const throttleStatus = z.object({
  mode: z.enum(['normal', 'narrow', 'stop']), maxImplementers: z.int().nullable(),
  reasons: throttleReasonsSchema, unknown: z.array(z.string()),
});
const capacityOutput = capacityResultSchema.extend({
  detail: z.string().optional(),
  throttling: z.record(z.string(), throttleStatus),
});

let scenario: ReturnType<typeof throttleScenario>;
let path: string;
let config: ReturnType<typeof throttleScenario>['config'];
beforeEach(() => {
  vi.spyOn(observation, 'github').mockReturnValue({ total_count: 0, workflow_runs: [] });
  scenario = throttleScenario(4); path = scenario.directory + '/config.json';
  config = scenario.config;
  writeFileSync(path, JSON.stringify(config));
  vi.spyOn(board, 'projectBoard').mockReturnValue({ version: 1, kind: 'board', openPrs: 0, project: 'example', repository: 'owner/repo', tasks: [], findings: [], findingState: localInventory(config, Date.now()), actionable: [] });
});
afterEach(() => { scenario.close(); });

it.each([[40, 'normal', 0, false], [19, 'narrow', 1, false], [4, 'stop', 3, false], [40, 'normal', 0, true]] as const)('surfaces quota %s with effective mode %s across all CLI projections', async (remaining, mode, reasonCount, unknown) => {
  const snapshot = throttleSnapshot(remaining);
  if (unknown) snapshot.products = [];
  scenario.collect.mockResolvedValue(snapshot);
  for (const command of ['board', 'briefing', 'capacity']) {
    let selector: string[];
    if (command === 'board') selector = [];
    else if (command === 'briefing') selector = ['--role', 'coordinator'];
    else selector = ['--role', 'coordinator', '--session', 'coordinator'];
    const output: string[] = [];
    for (const format of command === 'capacity' ? ['json'] : ['json', 'text']) {
      await runCli([command, '--config', path, ...selector, '--format', format, ...liveTextDetails(command, format)], value => output.push(value));
    }
    const status: unknown = JSON.parse(output[0]);
    const observed = { mode, reasons: Array.from({ length: reasonCount }, () => expect.any(Object) as unknown) };
    if (command === 'capacity') {
      const capacity = capacityOutput.parse(status);
      output.push(renderCapacity(capacity));
      expect(capacity).toMatchObject({ throttling: { example: observed } });
    } else if (command === 'briefing') {
      expect(status).toMatchObject({ board: { throttling: observed } });
    } else {
      expect(status).toMatchObject({ throttling: observed });
    }
    expect(output[1]).toContain(mode === 'normal' ? 'throttle: normal (not throttled)' : `throttle: ${mode}`);
    if (mode !== 'normal') expect(output[1]).toContain('until 2026-11-13T01:00:00Z');
    if (unknown) expect(output[1]).toContain('throttle quota unknown: codex/300');
    if (command === 'briefing') {
      expect(output[1]).toContain('Report throttle state changes to the configured supervisor');
      expect(renderBriefing(output[0])).toContain(`board: throttle: ${mode}`);
    }
  }
  expect(scenario.collect).toHaveBeenCalledTimes(5);
});

it('keeps the disabled CLI synchronous, avoids quota collection for specialist briefing, and enforces capacity role', async () => {
  const output: string[] = [];
  await runCli(['briefing', '--config', path, '--role', 'implementer'], value => output.push(value));
  expect(scenario.collect).not.toHaveBeenCalled();
  expect(output[0]).toContain('briefing');
  const untouched = vi.fn(() => 'validate selectors');
  expect(withThrottleCommand(cliInput(['briefing', '--config', path, '--role', 'unknown', '--format', 'json'], vi.fn()), untouched)).toBe('validate selectors');
  expect(withThrottleCommand(cliInput(['briefing', '--config', path, '--format', 'json'], vi.fn()), untouched)).toBe('validate selectors');
  expect(scenario.collect).not.toHaveBeenCalled();
  expect(() => runCli(['capacity', '--config', path, '--role', 'implementer', '--session', 'worker'], vi.fn())).toThrow('Forbidden: capacity.snapshot');
  expect(() => runCli(['board', '--config', path, '--role', 'coordinator'], vi.fn())).toThrow('board requires');
  expect(() => runCli(['board'], vi.fn())).toThrow('board requires');
  for (const selectors of [[], ['--role', 'coordinator'], ['--session', 'reader']]) {
    expect(() => runCli(['capacity', '--config', path, ...selectors], vi.fn())).toThrow('capacity requires');
    expect(() => withThrottleCommand(cliInput(['capacity', '--config', path, ...selectors], vi.fn()), vi.fn<() => void>())).toThrow('capacity requires role and session');
  }
  expect(scenario.collect).not.toHaveBeenCalled();
  scenario.collect.mockClear();
  delete config.capacity.throttle; writeFileSync(path, JSON.stringify(config));
  expect(runCli(['board', '--config', path], vi.fn())).toBeUndefined();
  expect(scenario.collect).not.toHaveBeenCalled();
});

function liveTextDetails(command: string, format: string) {
  return command === 'briefing' && format === 'text' ? ['--section', 'all'] : [];
}

it('keeps default planner briefing local and observes an explicitly selected board', async () => {
  const args = ['briefing', '--config', path, '--role', 'coordinator'];
  const output: string[] = [];
  await runCli(args, text => output.push(text));
  expect(scenario.collect).not.toHaveBeenCalled();
  await runCli([...args, '--section', 'board', '--format', 'json'], text => output.push(text));
  expect(JSON.parse(output.at(-1)!) as unknown).toHaveProperty(['throttling', 'mode'], 'stop');
  expect(scenario.collect).toHaveBeenCalledOnce();
});
