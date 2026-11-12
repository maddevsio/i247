import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as files from 'node:fs';
import * as runtime from '../src/throttle-runtime.js';
import { throttleBoard } from '../src/throttle-board.js';
import { renderBoard } from '../src/output/board.js';
import { renderCapacity } from '../src/output/capacity.js';
import { configuration } from './fixture.js';
import { throttleNow, throttleScenario, throttlePolicy, throttleReset, throttleSnapshot } from './throttle-fixture.js';

let scenario: ReturnType<typeof throttleScenario>;
beforeEach(() => { scenario = throttleScenario(); });
afterEach(() => { scenario.close(); });

function expectMode(config: ReturnType<typeof configuration>, mode: string) {
  return runtime.withThrottle(config, 'sample', () => { expect(runtime.currentThrottle(config, 'sample')?.mode).toBe(mode); });
}

it('keeps unconfigured synchronous callers unchanged and refuses unprepared configured gates', () => {
  const config = configuration();
  const collect = scenario.collect;
  expect(runtime.withThrottle(config, 'sample', () => 42)).toBe(42);
  expect(runtime.currentThrottle(config, 'sample')).toBeUndefined();
  expect(runtime.throttleQueueLimit(config, 'sample', 9)).toBe(9);
  expect(collect).not.toHaveBeenCalled();
  config.projects.sample.capacity.throttle = throttlePolicy();
  expect(() => runtime.requireThrottle(config, 'sample')).toThrow('observation required');
});

it('shares one observed snapshot, persists hysteresis, and automatically lifts at reset inside a command', async () => {
  const config = scenario.config;
  const collect = scenario.collect.mockResolvedValue(throttleSnapshot(4));
  await runtime.withThrottle(config, 'sample', async () => {
    expect(() => runtime.requireThrottle(config, 'sample')).toThrow('stop');
    expect((await runtime.throttleCapacity(config, 'sample')).throttling).toMatchObject({ sample: { mode: 'stop' } });
    expect(collect).toHaveBeenCalledOnce();
    vi.mocked(Date.now).mockReturnValue(Date.parse(throttleReset));
    expect(runtime.requireThrottle(config, 'sample')).toMatchObject({ mode: 'normal' });
  });
  vi.mocked(Date.now).mockReturnValue(throttleNow);
  collect.mockResolvedValue(throttleSnapshot(19));
  await runtime.withThrottle(config, 'sample', () => { expect(runtime.throttleQueueLimit(config, 'sample', 9)).toBe(1); });
  collect.mockResolvedValue(throttleSnapshot(24));
  await expectMode(config, 'narrow');
  collect.mockResolvedValue(throttleSnapshot(25));
  await expectMode(config, 'normal');
});

it('projects identical text and JSON state in board and capacity, including visibility-only providers', async () => {
  const config = scenario.config;
  const snapshot = throttleSnapshot(4);
  scenario.collect.mockResolvedValue(snapshot);
  const board = { version: 1, kind: 'board', project: 'sample', repository: 'owner/repo', tasks: [], findings: [], actionable: [] };
  delete config.projects.sample.capacity.throttle;
  expect(throttleBoard(config, 'sample', board)).toBe(board);
  expect(await runtime.throttleCapacity(config, 'sample')).toBe(snapshot);
  config.projects.sample.capacity.throttle = throttlePolicy();
  config.projects.sample.capacity.throttle.providers.codex!.spendCredits = true;
  config.projects.other = { ...config.projects.sample, capacity: { github: { reserve: 1500 } } };
  expect(await runtime.throttleCapacity(config, 'other')).toBe(snapshot);
  await runtime.withThrottle(config, undefined, async () => {
    const projected = throttleBoard(config, 'sample', board);
    const result = await runtime.throttleCapacity(config, 'sample');
    expect(renderBoard(projected)).toContain('visibility-only: codex/300');
    expect(renderCapacity(result)).toContain('visibility-only: codex/300');
    expect(result.throttling!.sample).toEqual('throttling' in projected ? projected.throttling : null);
    expect((await runtime.throttleCapacity(config)).throttling).toEqual(result.throttling);
  });
  delete config.projects.sample.githubReadiness;
  await runtime.withThrottle(config, 'sample', () => { expect(runtime.requireThrottle(config, 'sample')?.mode).toBe('normal'); });
});

it('fences confirmed credential switches without clearing a restriction when identity history is unavailable', async () => {
  const config = scenario.config;
  const directory = scenario.directory + '/project-24-7/capacity';
  files.mkdirSync(directory, { recursive: true });
  const path = directory + '/codex.json';
  files.writeFileSync(path, JSON.stringify({ binding: 'a'.repeat(64) }));
  scenario.collect.mockResolvedValue(throttleSnapshot(4));
  await expectMode(config, 'stop');
  files.rmSync(path);
  scenario.collect.mockResolvedValue(throttleSnapshot(7));
  await expectMode(config, 'stop');
  files.writeFileSync(path, JSON.stringify({ binding: 'b'.repeat(64) }));
  await expectMode(config, 'narrow');
  await expect(runtime.throttleCapacity(config)).rejects.toThrow('observation required');
});
