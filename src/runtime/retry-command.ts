import { millisecondsPerSecond } from '../model/time-units.js';
import { setTimeout } from 'node:timers/promises';
import { AdmissionBusy } from '../model/verb-refusal.js';
import { fileURLToPath } from 'node:url';

const directArgumentStart = 2;
const launcherArgumentStart = 4;
const admissionRetryBudgetMs = 120_000;

/** Replay the selected installation from any cwd, preserving literal operator args. */
export function transientRetryCommand(entry: string) {
  const launcher = process.env.I247_INVOKED_LAUNCHER;
  const program = launcher ? [launcher] : [process.execPath, '--import',
    fileURLToPath(new URL('../node_modules/tsx/dist/loader.mjs', entry)), fileURLToPath(entry)];
  const args = process.argv.slice(launcher ? launcherArgumentStart : directArgumentStart);
  const command = [...program, ...args].map(value => `'${value.replaceAll("'", "'\\''")}'`).join(' ');
  const directory = process.cwd().replaceAll("'", "'\\''");
  return `(cd '${directory}' && ${command})`;
}


/** Retry only pre-effect admission failures, after the invocation has released its locks. */
export async function waitForAdmission<T>(operation: () => T | Promise<T>, boundary = {
  now: () => performance.now(), pause: (ms: number) => setTimeout(ms),
}) {
  const deadline = boundary.now() + admissionRetryBudgetMs;
  let reported = false;
  for (;;) {
    try { return await operation(); }
    catch (error) {
      if (!(error instanceof AdmissionBusy)) throw error;
      const remaining = deadline - boundary.now();
      if (remaining <= 0) throw error;
      if (!reported) { process.stderr.write(`Waiting up to 120s: ${error.message}\n`); reported = true; }
      await boundary.pause(Math.min(millisecondsPerSecond, remaining));
    }
  }
}
