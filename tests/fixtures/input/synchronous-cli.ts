import { expect } from 'vitest';
import { runCli } from '../../../src/cli/cli.js';

export function runSynchronousCli(args: string[], write: (text: string) => void) {
  expect(runCli(args, write), 'This scenario requires a synchronous CLI command').toBeUndefined();
}
