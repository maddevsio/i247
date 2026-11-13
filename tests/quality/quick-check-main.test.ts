import { it, expect, vi } from 'vitest';
import * as quick from '../../src/quality/quick-check.js';
vi.mock('../../src/quality/quick-check.js');
it('returns the owning quick verification result as its exit status', async () => {
  try {
    for (const passed of [true, false]) {
      vi.resetModules();
      vi.mocked(quick.quickCheck).mockReturnValue(passed);
      await import('../../src/quality/quick-check-main.ts');
      expect(process.exitCode).toBe(passed ? 0 : 1);
    }
  } finally { process.exitCode = undefined; }
});
