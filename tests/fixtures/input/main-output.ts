import { onTestFinished, vi } from 'vitest';
import { runMain } from '../../../src/cli/main-entry.js';

export function mainOutput() {
  const stdout = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  const priorExit = process.exitCode;
  onTestFinished(() => {
    stdout.mockRestore();
    stderr.mockRestore();
    process.exitCode = priorExit;
  });
  return async (...args: string[]) => {
    stdout.mockClear();
    stderr.mockClear();
    process.exitCode = 0;
    await runMain(args, 'i247');
    return {
      stdout: stdout.mock.calls.map(([chunk]) => chunk).join(''),
      stderr: stderr.mock.calls.map(([chunk]) => chunk).join(''),
      exit: process.exitCode,
    };
  };
}
