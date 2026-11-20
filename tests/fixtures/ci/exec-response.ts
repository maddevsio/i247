import { execFileSync } from 'node:child_process';
import { vi } from 'vitest';

type ExecImplementation = Parameters<ReturnType<typeof vi.mocked<typeof execFileSync>>['mockImplementation']>[0];

export function overrideExecResponse(respond: (...args: Parameters<ExecImplementation>) => string | undefined) {
  const exec = vi.mocked(execFileSync);
  const fallback = exec.getMockImplementation();
  if (!fallback) throw new Error('Expected an installed execFileSync fixture');
  exec.mockImplementation((...args) => respond(...args) ?? fallback(...args));
}
