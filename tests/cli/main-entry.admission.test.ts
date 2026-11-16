import { afterEach, expect, it, vi } from 'vitest';
import { AdmissionBusy } from '../../src/model/verb-refusal.js';
import { runMain } from '../../src/cli/main-entry.js';
import { runCli } from '../../src/cli/cli.js';
vi.mock('../../src/cli/cli.js', () => ({ runCli: vi.fn() }));
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

it('re-enters the CLI with fresh observations when a foreign receipt completes', async () => {
  vi.useFakeTimers();
  vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  const stdout = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  vi.mocked(runCli).mockImplementationOnce(() => { throw new AdmissionBusy('foreign receipt pending'); }).mockImplementationOnce((_args, write) => { write('published'); });
  const result = runMain(['task-impl'], 'i247');
  await vi.advanceTimersByTimeAsync(1000);
  await result;
  expect(runCli).toHaveBeenCalledTimes(2);
  expect(stdout).toHaveBeenCalledWith('published');
});
