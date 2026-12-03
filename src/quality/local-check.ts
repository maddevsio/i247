import { millisecondsPerMinute } from '../model/time-units.js';
import { setTimeout } from 'node:timers/promises';
import { performance } from 'node:perf_hooks';
import { spawnSync } from 'node:child_process';
import { parseCLI } from 'vitest/node';
import { discoverConfig } from '../config/config-discovery.js';
import { loadConfig } from '../config/config-file.js';
import { hostLoadSensor } from '../sensors/host-load.js';

const hostLoadWaitMinutes = 10;
const hostLoadPollMs = 30_000;

/** Use effective sensor policy, including the configured operational store. */
function loadThreshold(env: NodeJS.ProcessEnv) {
  const path = env.CONFIG || discoverConfig();
  if (!path) return undefined;
  const sensor = loadConfig(path).sensors?.['host-load'];
  if (!sensor?.enabled) return undefined;
  const values = sensor.thresholds.filter(row => row.path === 'load5').map(row => row.above);
  return values.length ? Math.min(...values) : undefined;
}

function readLoad() {
  try { return hostLoadSensor.read().load5; }
  catch { return null; }
}

/** Admission only: no processes are killed, and unreadable load stays unknown. */
export async function waitForLocalLoad(env = process.env, boundary = {
  threshold: loadThreshold, load: readLoad, now: () => performance.now(),
  sleep: (ms: number) => setTimeout(ms), log: (line: string) => process.stderr.write(`${line}\n`),
}) {
  if (env.CI === 'true') return;
  const threshold = boundary.threshold(env);
  if (threshold === undefined) return;
  const started = boundary.now();
  let announced = false;
  for (;;) {
    const load = boundary.load();
    if (load === null || !Number.isFinite(load) || load <= threshold) return;
    if (!announced) { boundary.log(`waiting for host load ${load}/${threshold}`); announced = true; }
    if (boundary.now() - started >= hostLoadWaitMinutes * millisecondsPerMinute) throw new Error(`Host load still above ${threshold} after ${hostLoadWaitMinutes} minutes; retry the local check later`);
    await boundary.sleep(hostLoadPollMs);
  }
}

/** Gate before the build as well as Vitest; Vitest itself owns option parsing. */
export async function localCheck(args: string[], env = process.env) {
  const [mode, ...filters] = args;
  if (mode !== 'test' && mode !== 'conformance') { await waitForLocalLoad(env); return 0; }
  const vitest = mode === 'test' ? ['run', '--coverage'] : ['run', '--config', 'vitest.conformance.config.ts'];
  vitest.push(...filters);
  if (!parseCLI(['vitest', ...vitest]).filter.length) await waitForLocalLoad(env);
  for (const command of [['run', 'build'], ['exec', '--', 'vitest', ...vitest]]) {
    const result = spawnSync('npm', command, { stdio: 'inherit', env });
    if (result.status !== 0) return result.status ?? 1;
  }
  return 0;
}
