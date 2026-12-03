import { localInventory } from '../../src/findings/local-service.js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as files from 'node:fs';
import { resetAccount, withResetStore } from '../../src/capacity/capacity-reset-store.js';
import * as runtime from '../../src/throttle/throttle-runtime.js';
import * as boardProjection from '../../src/throttle/throttle-board.js';
import * as boardOutput from '../../src/board/render-board.js';
import * as capacityOutput from '../../src/capacity/render-capacity.js';
import { configuration } from '../fixtures/fixture.js';
import { throttleNow, throttleScenario, throttlePolicy, throttleReset, throttleSnapshot } from '../fixtures/throttle-fixture.js';

let scenario: ReturnType<typeof throttleScenario>;
beforeEach(() => { scenario = throttleScenario(); });
afterEach(() => { scenario.close(); });

function expectMode(config: ReturnType<typeof configuration>, mode: string) {
  return runtime.withThrottle(config, 'example', () => { expect(runtime.currentThrottle(config, 'example')?.mode).toBe(mode); });
}

it('keeps unconfigured synchronous callers unchanged and keeps unprepared capacity unknown', () => {
  const config = configuration();
  const collect = scenario.collect;
  expect(runtime.withThrottle(config, 'example', () => 42)).toBe(42);
  expect(runtime.currentThrottle(config, 'example')).toBeUndefined();
  expect(runtime.throttleQueueLimit(config, 'example', 9)).toBe(9);
  expect(collect).not.toHaveBeenCalled();
  config.capacity.throttle = throttlePolicy();
  expect(runtime.requireThrottle(config, 'example')).toBeUndefined();
});

it('shares one observed snapshot, persists hysteresis, and automatically lifts at reset inside a command', async () => {
  const config = scenario.config;
  const collect = scenario.collect.mockResolvedValue(throttleSnapshot(4));
  await runtime.withThrottle(config, 'example', async () => {
    expect(runtime.requireThrottle(config, 'example')?.mode).toBe('stop');
    expect((await runtime.throttleCapacity(config, 'example')).throttling).toMatchObject({ example: { mode: 'stop' } });
    expect(collect).toHaveBeenCalledOnce();
    vi.mocked(Date.now).mockReturnValue(Date.parse(throttleReset));
    expect(runtime.requireThrottle(config, 'example')).toMatchObject({ mode: 'normal' });
  });
  vi.mocked(Date.now).mockReturnValue(throttleNow);
  collect.mockResolvedValue(throttleSnapshot(19));
  await runtime.withThrottle(config, 'example', () => { expect(runtime.throttleQueueLimit(config, 'example', 9)).toBe(9); });
  collect.mockResolvedValue(throttleSnapshot(24));
  await expectMode(config, 'narrow');
  collect.mockResolvedValue(throttleSnapshot(25));
  await expectMode(config, 'normal');
});

it('projects identical text and JSON state in board and capacity, including visibility-only providers', async () => {
  const config = scenario.config;
  const snapshot = throttleSnapshot(4);
  scenario.collect.mockResolvedValue(snapshot);
  const board = { version: 1, kind: 'board', openPrs: 0, project: 'example', repository: 'owner/repo', tasks: [], findings: [], findingState: localInventory(config, Date.now()), actionable: [] };
  delete config.capacity.throttle;
  expect(boardProjection.throttleBoard(config, 'example', board)).toBe(board);
  expect(await runtime.throttleCapacity(config, 'example')).toBe(snapshot);
  config.capacity.throttle = throttlePolicy();
  expect(await runtime.throttleCapacity(config, 'example')).toBe(snapshot);
  config.capacity.throttle.providers.codex!.spendCredits = true;
  const other = structuredClone(config); other.id = 'other'; delete other.capacity.throttle;
  expect(await runtime.throttleCapacity(other, 'other')).toBe(snapshot);
  await runtime.withThrottle(config, undefined, async () => {
    const projected = boardProjection.throttleBoard(config, 'example', board);
    const result = await runtime.throttleCapacity(config, 'example');
    expect(boardOutput.renderBoard(projected)).toContain('visibility-only: codex/300');
    expect(capacityOutput.renderCapacity(result)).toContain('visibility-only: codex/300');
    expect(result.throttling!.example).toEqual('throttling' in projected ? projected.throttling : null);
    expect((await runtime.throttleCapacity(config)).throttling).toEqual(result.throttling);
  });
  delete config.githubReadiness;
  await runtime.withThrottle(config, 'example', () => { expect(runtime.requireThrottle(config, 'example')?.mode).toBe('normal'); });
});

it('fences confirmed credential switches without clearing a restriction when identity history is unavailable', async () => {
  const config = scenario.config;
  const directory = scenario.directory + '/i247/capacity';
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
  expect((await runtime.throttleCapacity(config)).throttling).toEqual({ example: undefined });
});

it('retains throttle history identity after repository rename and handles unconfigured repositories', () => {
  const config = configuration();
  const legacy = 'example/maddevsio/project-24-7';
  expect(runtime.throttleKey(config, 'example')).toBe(legacy);
  config.githubReadiness!.repository = 'maddevsio/project-24-7';
  expect(runtime.throttleKey(config, 'example')).toBe(legacy);
  delete config.githubReadiness;
  expect(runtime.throttleKey(config, 'example')).toBe('example/undefined');
});

it('shows persisted reset outcomes only for the observed account binding', async () => {
  const config = scenario.config;
  config.capacity.throttle!.providers.codex!.onThreshold = ['reset', 'narrow'];
  const account = resetAccount('codex', 'fixture-account');
  const directory = scenario.directory + '/i247/capacity';
  files.mkdirSync(directory, { recursive: true });
  files.writeFileSync(directory + '/codex.json', JSON.stringify({ binding: account }));
  const snapshot = throttleSnapshot(1);
  snapshot.products[0].quota.resets = { available_count: 3, expires_at: [] };
  scenario.collect.mockResolvedValue(snapshot);
  await withResetStore('codex', async (state, save) => {
    state.attempts.push({ key: 'crossing', window: 'codex/300/' + throttleReset, account, id: 'first', state: 'reset', remaining: 4, recovered: false }); save();
  });
  await runtime.withThrottle(config, 'example', async () => {
    const result = await runtime.throttleCapacity(config, 'example');
    expect(result.throttling!.example!.resetOperations).toEqual([{ provider: 'codex', outcome: 'reset' }]);
    expect(capacityOutput.renderCapacity(result)).toContain('reset operation: codex reset');
    expect(result.throttling!.example!.reasons.every(reason => reason.strategy !== 'reset')).toBe(true);
  });
});
