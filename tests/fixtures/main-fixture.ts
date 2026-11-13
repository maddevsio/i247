import * as fs from 'node:fs';
import * as childProcess from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { temporaryDirectory } from './temp-directory.js';
import { afterAll, expect, vi } from 'vitest';
import { runMain } from '../../src/cli/main-entry.js';
import { fixtureConfigFile } from './fixture.js';

export const fixtureFile = fixtureConfigFile();
afterAll(fixtureFile.remove);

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

export function expectSingleRefusal(result: { status: number | null; stdout: unknown; stderr: unknown }) {
  expect(result.status).toBe(2);
  expect(result.stdout).toBe('');
  expect(String(result.stderr).trim().split('\n')).toHaveLength(2);
  expect(result.stderr).toContain('github calls: 0 (writes 0) · REST 0 · GraphQL 0 · graphql points: 0\n');
}

export async function invokeMainInput(command: string, input: string) {
  const read = vi.spyOn(fs, 'readFileSync').mockReturnValueOnce(input);
  try { return await invokeMain([command, '--input', '-']); }
  finally { read.mockRestore(); }
}

/** A real CLI subprocess with a private filesystem boundary. */
export function mainProcessFixture(prefix: string) {
  const directory = temporaryDirectory(prefix);
  return {
    ...directory,
    file: (name: string, text: string) => { const path = join(directory.path, name); writeFileSync(path, text); return path; },
    run: (args: string[], options: childProcess.SpawnSyncOptionsWithStringEncoding = { encoding: 'utf8' }) => childProcess.spawnSync(process.execPath, ['dist/main.js', ...args], options),
  };
}
