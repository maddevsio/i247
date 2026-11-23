import { progressHeartbeatMs } from './command-progress-wait.ts';
import { commandHeartbeat, commandWaiting } from './command-progress.ts';

/** Synchronous process boundaries cannot service timers; split only the wait, not the operation. */
export function progressWait(delay: number, what: string) {
  commandWaiting({ what });
  try {
    for (let remaining = delay; remaining > 0; remaining -= progressHeartbeatMs) {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT)), 0, 0, Math.min(remaining, progressHeartbeatMs));
      commandHeartbeat();
    }
  } finally { commandWaiting(null); }
}
