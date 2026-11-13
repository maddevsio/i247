import { spawnSync } from 'node:child_process';
import { expect, it, vi } from 'vitest';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn(), spawnSync: vi.fn() }));
it('authenticates through the same native boundary before dependencies exist', async () => {
  const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  const previous = process.exitCode;
  for (const status of [0, 1, null]) {
    vi.resetModules();
    vi.mocked(spawnSync).mockReturnValue({ status } as ReturnType<typeof spawnSync>);
    await import('../../src/github/github-auth-main.js');
    expect(process.exitCode).toBe(status ?? 1);
    expect(spawnSync).toHaveBeenCalledWith('gh', ['auth', 'status'], expect.objectContaining({ timeout: 30000 }));
    expect(stderr).toHaveBeenLastCalledWith('github calls: 1 (writes 0) · REST 1 · GraphQL 0 · graphql points: 0\n');
  }
  process.exitCode = previous;
  stderr.mockRestore();
});
