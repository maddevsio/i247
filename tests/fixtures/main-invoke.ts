import * as fs from 'node:fs';
import { vi } from 'vitest';
import { runMain } from '../../src/cli/main-entry.js';

export async function invokeMain(args: string[]) {
  const previous = process.exitCode;
  const path = process.env.PATH;
  const output = { stdout: [] as string[], stderr: [] as string[] };
  const capture = function (this: NodeJS.WriteStream, chunk: unknown) {
    output[this === process.stdout ? 'stdout' : 'stderr'].push(String(chunk));
    return true;
  };
  const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(capture);
  const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(capture);
  process.exitCode = undefined;
  process.env.PATH = '';
  try {
    await runMain(['--quiet', ...args], new URL('../../src/main.ts', import.meta.url).href);
    return { status: process.exitCode ?? 0, stdout: output.stdout.join(''), stderr: output.stderr.join('') };
  } finally {
    process.exitCode = previous;
    process.env.PATH = path;
    stdout.mockRestore();
    stderr.mockRestore();
  }
}

export async function invokeMainInput(command: string, input: string) {
  const read = vi.spyOn(fs, 'readFileSync').mockReturnValueOnce(input);
  try { return await invokeMain([command, '--input', '-']); }
  finally { read.mockRestore(); }
}
