import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import { afterEach, expect, it, vi } from 'vitest';
import * as childProcess from 'node:child_process';
vi.mock('node:child_process');
import { coordinatorTurnRate } from '../../src/sensors/coordinator-turn-rate.js';

afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

it('reports actual CLI counts without inventing a window from untimestamped messages', () => {
  const read = vi.mocked(childProcess.execFileSync).mockReturnValue(JSON.stringify({ thread: { threadId: 'coordinator', runCount: 4186 }, messages: [{ role: 'assistant', runId: 'run:5112', text: 'Done' }, { role: 'user', text: 'Next' }] }));
  expect(coordinatorTurnRate('/path/to/t3', 'coordinator')).toMatchObject({ turnsPerHour: null, source: 'coordinator', runCount: 4186, sampledAssistantMessages: 1, reason: asymmetric.stringContaining('omits message timestamps') });
  expect(read).toHaveBeenCalledWith('/path/to/t3', ['thread', 'show', 'coordinator', '--json', '--messages', '100'], expect.objectContaining({ timeout: 30000 }));
});

it('keeps missing, malformed and unavailable sources unknown', () => {
  expect(coordinatorTurnRate()).toMatchObject({ turnsPerHour: null, source: null });
  expect(coordinatorTurnRate('/path/to/t3')).toMatchObject({ turnsPerHour: null });
  const read = vi.mocked(childProcess.execFileSync).mockReturnValue('bad json');
  expect(coordinatorTurnRate('/path/to/t3', 'id').reason).toContain('unavailable');
  read.mockReturnValueOnce(JSON.stringify({ thread: { threadId: 'another-thread', runCount: 12 }, messages: [] }));
  expect(coordinatorTurnRate('/path/to/t3', 'id')).toMatchObject({ turnsPerHour: null, reason: asymmetric.stringContaining('unavailable') });
  read.mockImplementation(() => { throw new Error('private subprocess diagnostic'); });
  expect(coordinatorTurnRate('/path/to/t3', 'id').reason).not.toContain('private');
});

it('measures a labelled lifetime average from the observed run count and creation time', () => {
  vi.useFakeTimers().setSystemTime(new Date('2026-11-15T12:00:00Z'));
  const read = vi.mocked(childProcess.execFileSync);
  const activity = { thread: { threadId: 'coordinator', runCount: 12, createdAt: '2026-11-15T10:00:00Z' }, messages: [] };
  read.mockReturnValue(JSON.stringify(activity));
  expect(coordinatorTurnRate('/path/to/t3', 'coordinator')).toMatchObject({ turnsPerHour: 6, window: 'lifetime', since: activity.thread.createdAt, until: '2026-11-15T12:00:00.000Z', runCount: 12 });
  activity.thread.runCount = 0;
  read.mockReturnValue(JSON.stringify(activity));
  expect(coordinatorTurnRate('/path/to/t3', 'coordinator').turnsPerHour).toBe(0);
  for (const createdAt of ['2026-11-15T12:00:00Z', '2026-11-16T12:00:00Z', 'invalid']) {
    read.mockReturnValue(JSON.stringify({ ...activity, thread: { ...activity.thread, createdAt } }));
    expect(coordinatorTurnRate('/path/to/t3', 'coordinator').turnsPerHour).toBeNull();
  }
});
