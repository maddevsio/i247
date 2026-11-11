import { afterEach, expect, it, vi } from 'vitest';

vi.mock('../src/cli.js', () => ({ runCli: vi.fn() }));
afterEach(() => { process.exitCode = undefined; vi.restoreAllMocks(); });

it('prints expected refusals on one stderr line with exit 2 and preserves unexpected failures', async () => {
  for (const expected of [true, false]) {
    vi.resetModules();
    const { VerbRefusal } = await import('../src/verb-refusal.js');
    const { runCli } = await import('../src/cli.js');
    const error = expected ? new VerbRefusal('Delivery blocked:\nMissing result\r\nReview required') : new Error('Transport failed');
    vi.mocked(runCli).mockImplementation(() => { throw error; });
    const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const stdout = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    if (expected) {
      await import('../src/main.js');
      expect(stderr.mock.calls).toEqual([['Refused: Delivery blocked: Missing result Review required\n']]);
      expect(process.exitCode).toBe(2);
    } else {
      await expect(import('../src/main.js')).rejects.toBe(error);
      expect(stderr).not.toHaveBeenCalled();
      expect(process.exitCode).toBeUndefined();
    }
    expect(stdout).not.toHaveBeenCalled();
    process.exitCode = undefined;
    vi.restoreAllMocks();
  }
});
