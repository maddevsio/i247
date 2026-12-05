import { requireIgnoredStateDirectory, runtimeStatePath } from '../config/local-ignore.js';
import { spawnSync } from 'node:child_process';
import { closeSync, constants, fstatSync, mkdirSync, openSync } from 'node:fs';
import { platform } from 'node:os';
import { join } from 'node:path';
import type { FactoryConfig } from '../config/config.js';
import { coreStore } from '../config/state/core-store.js';
import { primaryRoot } from '../config/state/state-path.js';
import { isDeepStrictEqual } from 'node:util';
import type { CoreState, ScheduleObservation } from '../config/state/state-schema.js';
import { processInstance } from '../platform/process-instance.js';
import { VerbRefusal } from '../model/verb-refusal.js';

export const runnerPassSource = 'Actual foreground i247 schedule pass';
const writerSource = 'Actual foreground schedule writer';
const loopSource = 'Actual schedule loop startup';
const lockBusy = 75;
const ownerOnly = 0o600;

function lockPath(root: string) {
  return join(runtimeStatePath(root), 'schedule-loop.lock');
}

/** Flock belongs to the open file description shared with the short-lived helper. */
function tryLock(fd: number, probe = false) {
  if (!fstatSync(fd).isFile()) throw new Error('Scheduler lock must be a regular file');
  const command = platform() === 'darwin' ? '/usr/bin/perl' : 'flock';
  const args = command === 'flock'
    ? [...(probe ? ['--shared', '--nonblock'] : ['--timeout', '0.1']), '--conflict-exit-code', String(lockBusy), '0']
    : ['-MFcntl=:flock', '-e', 'exit 0 if flock(STDIN, (shift ? LOCK_SH : LOCK_EX)|LOCK_NB); exit($!{EWOULDBLOCK} ? 75 : 74);', probe ? '1' : '0'];
  const result = spawnSync(command, args, { stdio: [fd, 'ignore', 'ignore'] });
  if (result.status === 0) return true;
  if (result.status === lockBusy) return false;
  throw new Error(`Cannot test scheduler lock with ${command}: ${result.error?.message ?? `exit ${result.status}`}`);
}

export function schedulerLockState(config: FactoryConfig) {
  try {
    const fd = openSync(lockPath(primaryRoot(config.root)), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try { return tryLock(fd, true) ? 'free' : 'held'; }
    finally { closeSync(fd); }
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'free' : 'unknown';
  }
}

function acquire(config: FactoryConfig) {
  const root = primaryRoot(config.root);
  const directory = runtimeStatePath(root);
  requireIgnoredStateDirectory(root, directory);
  mkdirSync(directory, { recursive: true });
  const path = lockPath(root);
  // Keep the inode in place after close so all contenders lock the same file.
  const fd = openSync(path, constants.O_CREAT | constants.O_RDWR | constants.O_NOFOLLOW, ownerOnly);
  try {
    if (!tryLock(fd)) throw new VerbRefusal('i247 Scheduler already active · wait for the current scheduler to exit');
    return () => closeSync(fd);
  } catch (error) { closeSync(fd); throw error; }
}

export function schedulerWriter(core: CoreState | null) {
  return core?.guards['schedule-loop'] ?? Object.values(core?.guards ?? {}).find(guard => guard.source === writerSource);
}

type Guard = CoreState['guards'][string];

function registerWriter(config: FactoryConfig, loop: boolean) {
  const actual = processInstance(process.pid);
  if (actual.state !== 'running') throw new VerbRefusal('Current scheduler process instance is unavailable');
  const guard = { pid: process.pid, processInstance: actual.identity, observedAt: new Date().toISOString(), source: writerSource };
  coreStore(config).update((state, save) => {
    if (!state) return;
    // The lease excludes all other built-in writers. Leave unrelated state guards intact.
    for (const [key, previous] of Object.entries(state.guards)) {
      if (key === 'schedule-loop' || key === `process:${previous.pid}` && previous.source === writerSource) delete state.guards[key];
    }
    state.guards[`process:${guard.pid}`] = guard;
    if (loop) state.guards['schedule-loop'] = { ...guard, source: loopSource };
    state.recovery = { ...state.recovery, status: 'unknown', source: writerSource, at: null };
    save(state);
  });
  return guard;
}

function retireReceipt(receipt: ScheduleObservation, source: string) {
  receipt.enabled = false;
  receipt.nextRunAt = null;
  receipt.observedAt = new Date().toISOString();
  receipt.source = source;
}

export function runningReceipts(state: CoreState, guard: Guard) {
  return Object.values(state.schedules ?? {}).filter(receipt => receipt.backend === 'i247'
    && receipt.installationId === state.installation.id && receipt.source === runnerPassSource
    && receipt.schedulerId === String(guard.pid) && receipt.processInstance === guard.processInstance && receipt.enabled);
}

/** A successful pass retires work removed or disabled by the settings it just adopted. */
export function retireDisabledSchedules(config: FactoryConfig) {
  coreStore(config).update((state, save) => {
    const guard = state?.guards['schedule-loop'];
    if (!state || !guard) return;
    const declarations = config.scheduling!.schedules;
    const retired = runningReceipts(state, guard).filter(receipt => {
      const desired = declarations[receipt.scheduleId];
      return desired?.backend !== 'i247' || !desired.enabled;
    });
    if (!retired.length) return;
    for (const receipt of retired) retireReceipt(receipt, 'Actual foreground i247 schedule loop configuration adoption');
    save(state);
  });
}

function releaseWriter(config: FactoryConfig, guard: Guard, loop: boolean) {
  coreStore(config).update((state, save) => {
    if (!state) return;
    const key = `process:${guard.pid}`;
    if (isDeepStrictEqual(state.guards[key], guard)) delete state.guards[key];
    if (loop && isDeepStrictEqual(state.guards['schedule-loop'], { ...guard, source: loopSource })) delete state.guards['schedule-loop'];
    for (const receipt of runningReceipts(state, guard)) retireReceipt(receipt,
      loop ? 'Actual foreground i247 schedule loop shutdown' : 'Actual foreground i247 schedule pass release');
    save(state);
  });
}

export function schedulerOwnership(config: FactoryConfig, loop: boolean, dryRun: boolean) {
  const close = acquire(config);
  let guard: Guard | undefined;
  try {
    if (!dryRun) guard = registerWriter(config, loop);
  } catch (error) { close(); throw error; }
  return () => {
    try { if (guard) releaseWriter(config, guard, loop); }
    finally { close(); }
  };
}
