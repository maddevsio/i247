import { expect, it, vi } from 'vitest';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { t3CliDriver } from '../../src/schedules/schedule-driver.js';
import * as files from 'node:fs';

it('executes explicit commands and HOME fallback with prefix and send argv, without a shell', () => {
  const directory = temporaryDirectory('schedule-driver-');
  try {
    vi.stubEnv('HOME', directory.path);
    vi.stubEnv('PATH', directory.path);
    const bin = directory.path + '/.t3/bin';
    files.mkdirSync(bin, { recursive: true });
    const output = directory.path + '/argv.json';
    const script = 'require("fs").writeFileSync(process.argv[1], JSON.stringify(process.argv.slice(2)))';
    files.writeFileSync(bin + '/t3', `#!${process.execPath}\nprocess.argv.splice(1, 1); ${script}`, { mode: 0o755 });
    for (const command of [[process.execPath, '-e', script, output], ['t3', output]]) {
      t3CliDriver(command).send({ role: 'supervisor', threadId: 'thread', message: 'hello; $(no)' });
      expect(JSON.parse(files.readFileSync(output, 'utf8'))).toEqual(['thread', 'send', 'thread', 'hello; $(no)']);
    }
  } finally { vi.unstubAllEnvs(); directory.remove(); }
});
