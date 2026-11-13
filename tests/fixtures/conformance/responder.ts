import { spawnSync } from 'node:child_process';
import { closeSync, openSync, readFileSync, watch, writeFileSync, writeSync, constants } from 'node:fs';
import { join } from 'node:path';
import { transportResponse } from './transport.mjs';
import { processResponse } from './process.mjs';

/** Keep fixture interpretation warm while each CLI and transport boundary stays a process. */
export function fixtureResponder(root: string, responded?: (elapsed: number) => void) {
  const path = (name: string) => join(root, `client-${name}`);
  const fifo = spawnSync('mkfifo', [path('response')], { encoding: 'utf8' });
  if (fifo.status !== 0) throw new Error(`Fixture FIFO: ${fifo.stderr}`);
  // Holding both ends avoids blocking the Vitest event loop if a CLI times out.
  const response = openSync(path('response'), constants.O_RDWR);
  writeFileSync(path('ready'), '');
  const watcher = watch(path('ready'), () => {
    const started = performance.now();
    const command = readFileSync(path('ready'), 'utf8');
    if (!command) return;
    writeFileSync(path('ready'), '');
    const args = readFileSync(path('args'), 'utf8').split('\0').slice(0, -1);
    const result = command === 'gh'
      ? transportResponse(root, args, readFileSync(path('input'), 'utf8'))
      : processResponse(root, command, args, readFileSync(path('cwd'), 'utf8'));
    writeFileSync(path('stdout'), result.stdout ?? '');
    writeFileSync(path('stderr'), result.stderr ?? '');
    responded?.(performance.now() - started);
    writeSync(response, `${result.exit}\n`);
  });
  return () => { watcher.close(); closeSync(response); };
}
