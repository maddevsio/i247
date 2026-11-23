import { progressHeartbeatMs } from './command-progress-wait.ts';
import { millisecondsPerSecond } from '../model/time-units.ts';
import { commandHeartbeat, commandWaiting } from './command-progress.ts';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readdirSync, rmdirSync } from 'node:fs';
import { join } from 'node:path';

const maximumRetryDelayMs = 250;
const retryGrowthFactor = 2;

function raced(error: unknown): boolean {
  if (['ENOENT', 'EEXIST', 'ENOTEMPTY'].includes((error as NodeJS.ErrnoException).code!)) return true;
  throw error;
}

function alive(pid: number): boolean {
  try { process.kill(pid, 0); return true; }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ESRCH') return false;
    throw error;
  }
}

/** Negative PID selects a POSIX process group, including surviving children.
 * Atomic directory ownership; never expire a live process or recursively delete a successor. */
export function acquireLock(directory: string, pid = process.pid, isAlive = alive): (() => void) | undefined {
  const holder = `${pid}-${Date.now() - Math.floor(process.uptime() * millisecondsPerSecond)}-${randomUUID()}`;
  const owner = join(directory, holder);
  try {
    mkdirSync(directory, { mode: 0o700 });
    try {
      mkdirSync(owner);
      // A paused initializer may resume inside a replacement directory.
      // Only a sole holder can enter; competing initializers withdraw.
      const holders = readdirSync(directory);
      if (holders.length === 1 && holders[0] === holder) {
        return () => {
          // Only our exact holder may release this directory.
          try { rmdirSync(owner); rmdirSync(directory); } catch (error) { raced(error); }
        };
      }
      rmdirSync(owner);
    } catch (error) { raced(error); }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
      raced(error);
      return undefined;
    }
    try {
      const holders = readdirSync(directory);
      for (const holder of holders) {
        const match = /^(-?\d+)-(\d+)-[a-f0-9-]+$/.exec(holder);
        if (!match || isAlive(Number(match[1]))) return undefined;
        rmdirSync(join(directory, holder));
      }
      rmdirSync(directory);
      return acquireLock(directory, pid, isAlive);
    } catch (error) { raced(error); }
  }
  return undefined;
}

/** Setup waits with capped backoff; issue publications use acquireLock without waiting. */
export function waitForLock(directory: string, pid = process.pid): { release: () => void; waited: boolean } {
  let delay = 10;
  let waited = false;
  let heartbeatAt = Date.now() + progressHeartbeatMs;
  for (;;) {
    const release = acquireLock(directory, pid);
    if (release) {
      if (waited) commandWaiting(null);
      return { release, waited };
    }
    if (!waited) commandWaiting({ what: `local lock ${directory}` });
    waited = true;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT)), 0, 0, delay);
    if (Date.now() >= heartbeatAt) { commandHeartbeat(); heartbeatAt = Date.now() + progressHeartbeatMs; }
    delay = Math.min(delay * retryGrowthFactor, maximumRetryDelayMs);
  }
}
