import { expect, it, vi } from 'vitest';
import * as gate from '../../tools/hol/gate.ts';

vi.mock('../../tools/hol/gate.ts', { spy: true });

it('passes the default or selected ref and sets the command result', async () => {
  const previous = process.exitCode;
  const run = vi.mocked(gate.runGate).mockReturnValue(2);
  try {
    for (const ref of [undefined, 'fixture-ref']) {
      vi.stubEnv('HOL_REF', ref);
      vi.resetModules();
      await import('../../tools/hol/hol-main.ts');
      expect(run).toHaveBeenLastCalledWith(ref ?? 'HEAD', process.cwd(), process.env);
      expect(process.exitCode).toBe(2);
    }
  } finally { vi.unstubAllEnvs(); process.exitCode = previous; }
});
