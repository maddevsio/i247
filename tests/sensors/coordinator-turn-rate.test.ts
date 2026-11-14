import { afterEach, expect, it, vi } from 'vitest';
import * as childProcess from 'node:child_process';
vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
import { coordinatorTurnRate } from '../../src/sensors/coordinator-turn-rate.js';

afterEach(() => vi.restoreAllMocks());

it('reports actual CLI counts without inventing a window from untimestamped messages', () => {
  const read = vi.mocked(childProcess.execFileSync).mockReturnValue(JSON.stringify({ thread: { threadId: 'coordinator', runCount: 4186 }, messages: [{ role: 'assistant', runId: 'run:5112', text: 'Done' }, { role: 'user', text: 'Next' }] }));
  expect(coordinatorTurnRate('/path/to/t3', 'coordinator')).toMatchObject({ turnsPerHour: null, source: 'coordinator', runCount: 4186, sampledAssistantMessages: 1, reason: expect.stringContaining('omits message timestamps') });
  expect(read).toHaveBeenCalledWith('/path/to/t3', ['thread', 'show', 'coordinator', '--json', '--messages', '100'], expect.objectContaining({ timeout: 30000 }));
});

it('keeps missing, malformed and unavailable sources unknown', () => {
  expect(coordinatorTurnRate()).toMatchObject({ turnsPerHour: null, source: null });
  expect(coordinatorTurnRate('/path/to/t3')).toMatchObject({ turnsPerHour: null });
  const read = vi.mocked(childProcess.execFileSync).mockReturnValue('bad json');
  expect(coordinatorTurnRate('t3', 'id').reason).toContain('unavailable');
  read.mockImplementation(() => { throw new Error('private subprocess diagnostic'); });
  expect(coordinatorTurnRate('t3', 'id').reason).not.toContain('private');
});
