import { expect, it, vi } from 'vitest';
import { commandPhase, progressOwner, withPhaseProgress } from '../../src/platform/command-progress.js';

it('reports live phase boundaries, elapsed times and counter deltas without changing the result', () => {
  let now = 0;
  let calls = 0;
  const lines: string[] = [];
  const result = withPhaseProgress('deliver', () => {
    expect(lines).toEqual(['deliver: observe started\n']);
    now = 3100; calls = 2;
    commandPhase('merge');
    expect(lines).toContain('deliver: observe 3.1s; calls 2, writes 0, points 2\n');
    now = 5200; calls = 5;
    return { merged: true };
  }, { clock: () => now, counters: () => ({ calls, writes: 0, points: calls }), write: line => { lines.push(line); } });
  expect(result).toEqual({ merged: true });
  expect(lines.slice(-2)).toEqual(['deliver: merge 2.1s; calls 3, writes 0, points 3\n', 'deliver: total 5.2s; calls 5, writes 0, points 5\n']);
});

it('prints failures with unknown accounting and releases the invocation after exceptions', () => {
  const write = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  const error = new Error('private failure');
  expect(() => withPhaseProgress('deliver', () => { throw error; })).toThrow(error);
  expect(write.mock.calls.map(call => call[0])).toEqual([
    'deliver: observe started\n',
    expect.stringMatching(/^deliver: observe \d+\.\ds failed; calls unknown, writes unknown, points unknown\n$/),
    expect.stringMatching(/^deliver: total \d+\.\ds failed; calls unknown, writes unknown, points unknown\n$/),
  ]);
  commandPhase('outside');
  expect(write).toHaveBeenCalledTimes(3);
  write.mockRestore();
});

it('isolates nested invocations and handles phases with no preceding phase', () => {
  const lines: string[] = [];
  withPhaseProgress('deliver', () => {
    withPhaseProgress('deliver', () => commandPhase('inner'), { write: () => {} });
    commandPhase('outer');
  }, { clock: () => 0, write: line => { lines.push(line); }, counters: () => ({ calls: null, writes: 0, points: null }) });
  expect(lines.at(-2)).toBe('deliver: outer 0.0s; calls unknown, writes 0, points unknown\n');
  expect(lines.at(-1)).toBe('deliver: total 0.0s; calls unknown, writes 0, points unknown\n');
});

it('keeps an unavailable observation unknown when accounting becomes available mid-command', () => {
  const write = vi.fn();
  let available = false;
  withPhaseProgress('deliver', () => { available = true; }, {
    clock: () => 0, write,
    counters: () => ({ calls: available ? 1 : null, writes: 0, points: null }),
  });
  expect(write.mock.calls.at(-1)![0]).toBe('deliver: total 0.0s; calls unknown, writes 0, points unknown\n');
});

it('reuses internal dispatch without closing its CLI reporter and keeps other commands separate', () => {
  const write = vi.fn();
  withPhaseProgress('deliver', () => {
    withPhaseProgress('deliver', () => commandPhase('merge'), { reuse: true, owner: 'implementer/session' });
    expect(progressOwner()).toBe('implementer/session');
    expect(write.mock.calls.some(call => String(call[0]).includes('total'))).toBe(false);
    withPhaseProgress('nested', () => commandPhase('work'), { reuse: true, write });
  }, { clock: () => 0, write });
  expect(write.mock.calls.filter(call => String(call[0]).startsWith('deliver: total'))).toHaveLength(1);
  expect(write.mock.calls.filter(call => String(call[0]).startsWith('deliver: observe started'))).toHaveLength(1);
  expect(write.mock.calls.some(call => String(call[0]).startsWith('nested: total'))).toBe(true);
});
