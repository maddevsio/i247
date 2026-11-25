import type { execFile } from 'node:child_process';
import { vi } from 'vitest';
export function mockMetadata(command: typeof execFile, output: (file: string, args: string[], options: object) => string) {
  return vi.mocked(command).mockImplementation(((file: string, args: string[], options: object,
    callback: (error: null, stdout: string, stderr: string) => void) => {
    callback(null, output(file, args, options), '');
  }) as typeof execFile);
}
