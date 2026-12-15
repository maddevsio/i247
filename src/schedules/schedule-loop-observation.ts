import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { z } from 'zod';
import { runtimeStatePath } from '../config/local-ignore.js';
import { primaryRoot, safePath } from '../config/state/path.js';
import type { FactoryConfig } from '../config/config.js';
import { processInstance } from '../platform/process-instance.js';
import { fullSourceSha } from '../runtime/package-provenance.js';
import { schedulerLockState } from './schedule-ownership.js';

const failureReasonLimit = 1000;
const observationSchema = z.strictObject({
  project: z.string(), stateDirectory: z.string(),
  pid: z.int().positive(), instance: z.string(), sha: z.string().regex(fullSourceSha).optional(),
  runtimeRoot: z.string().optional(), stableLauncher: z.boolean(),
  firstSuccess: z.iso.datetime().optional(),
  lastSuccess: z.iso.datetime().optional(),
  failure: z.strictObject({ count: z.int().positive(), at: z.iso.datetime(), reason: z.string() }).optional(),
});

function observationPath(config: FactoryConfig) {
  return safePath(join(runtimeStatePath(primaryRoot(config.root)), 'schedule-loop-observation.json'));
}

function stateDirectory(config: FactoryConfig) {
  return resolve(primaryRoot(config.root), config.state.directory);
}

export function observeScheduleLoop(config: FactoryConfig, lock = schedulerLockState(config)) {
  if (lock !== 'held') return;
  try {
    const observation = observationSchema.parse(JSON.parse(readFileSync(observationPath(config), 'utf8')));
    if (observation.project !== config.id || observation.stateDirectory !== stateDirectory(config)) return;
    const actual = processInstance(observation.pid);
    if (actual.state === 'running' && actual.identity === observation.instance) return observation;
  } catch { /* Older loops and unreadable observations leave the running identity unknown. */ }
}

/** The loop owns the scheduler lock while publishing this local atomic observation. */
export function scheduleLoopReporter(config: FactoryConfig, runtime: { sha: string; root: string } | undefined, stableLauncher: boolean) {
  const actual = processInstance(process.pid);
  if (actual.state !== 'running') return;
  const observation: z.infer<typeof observationSchema> = {
    project: config.id, stateDirectory: stateDirectory(config), pid: process.pid, instance: actual.identity, sha: runtime?.sha, runtimeRoot: runtime?.root, stableLauncher,
  };
  const save = () => {
    try {
      const path = observationPath(config), temporary = safePath(`${path}.tmp`);
      writeFileSync(temporary, JSON.stringify(observation), { mode: 0o600 });
      renameSync(temporary, path);
    } catch (error) { process.stderr.write(`schedule loop observation: ${String(error)}\n`); }
  };
  save();
  return {
    close() { rmSync(observationPath(config), { force: true }); },
    succeeded() {
      observation.lastSuccess = new Date().toISOString();
      observation.firstSuccess ??= observation.lastSuccess;
      delete observation.failure;
      save();
    },
    failed(error: unknown) {
      observation.failure = {
        count: (observation.failure?.count ?? 0) + 1, at: new Date().toISOString(),
        reason: String(error).slice(0, failureReasonLimit),
      };
      save();
    },
  };
}
