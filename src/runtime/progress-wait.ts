import { commandHeartbeat, commandWaiting } from '../cli/command-progress.ts';

/** Synchronous process boundaries cannot service timers; split only the wait, not the operation. */
export function progressWait(delay: number, what: string) {
  commandWaiting({ what });
  try {
    for (let remaining = delay; remaining > 0; remaining -= 10000) {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.min(remaining, 10000));
      commandHeartbeat();
    }
  } finally { commandWaiting(null); }
}
