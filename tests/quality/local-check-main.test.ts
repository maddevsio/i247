import { expect, it, vi } from 'vitest';
import { localCheck } from '../../src/quality/local-check.js';
vi.mock('../../src/quality/local-check.js');

it('reports the check result and admission errors through the process exit code', async () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  try {
    vi.mocked(localCheck).mockResolvedValueOnce(0).mockRejectedValueOnce(new Error('busy'));
    for (const code of [0, 1]) {
      vi.resetModules();
      await import('../../src/quality/local-check-main.ts');
      expect(process.exitCode).toBe(code);
    }
    expect(error).toHaveBeenCalledWith('Error: busy');
  } finally { error.mockRestore(); process.exitCode = undefined; }
});
