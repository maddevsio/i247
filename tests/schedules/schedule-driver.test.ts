import { expect, it, vi } from 'vitest';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { t3CliDriver } from '../../src/schedules/schedule-driver.js';
import * as files from 'node:fs';

it('executes only the queue send argv without a shell', () => {
  const directory = temporaryDirectory('schedule-driver-');
  const path = directory.path + '/argv.json';
  vi.stubEnv('PATH', '');
  try {
    t3CliDriver([process.execPath, '-e', 'require("fs").writeFileSync(process.argv[1], JSON.stringify(process.argv.slice(2)))', path]).send({ role: 'supervisor', threadId: 'thread', message: 'hello; $(no)' });
    expect(JSON.parse(files.readFileSync(path, 'utf8'))).toEqual(['thread', 'send', 'thread', 'hello; $(no)']);
  } finally { vi.unstubAllEnvs(); directory.remove(); }
});
