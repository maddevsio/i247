import { existsSync, lstatSync, mkdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import type { FactoryConfig } from '../config/config.js';
import { coreStore } from '../config/state/core-store.js';
import type { CoreState, ScheduleObservation } from '../config/state/state-schema.js';
import { acquireLock } from '../platform/node-lock.js';
import { processInstance } from '../platform/process-instance.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { selectedConfigSource } from '../config/config-source.js';

const ownerSchema = z.strictObject({ installation: z.string(), root: z.string(), project: z.string(), backend: z.literal('i247'),
  pid: z.number().int().positive(), instance: z.string().min(1), loop: z.boolean(), dryRun: z.boolean(), token: z.uuid() });
type Owner = z.infer<typeof ownerSchema>;
type Installation = Pick<Owner, 'installation' | 'root' | 'project' | 'backend'>;
type Previous = { owner: Owner; alive: boolean; absent: boolean };
type Gone = { pid: number; instance?: string; absent: boolean };
export type SchedulerLease = { kind: 'owned'; register: () => void; release: () => void };
type Survivor = { kind: 'reused'; pid: number; instance: string; installation: string; backend: 'i247' };

export const runnerPassSource = 'Actual foreground i247 schedule pass';

function refuse(detail: string): never { throw new VerbRefusal(`Schedule overlap or unknown ownership: ${detail}; preserve evidence and reconcile explicitly`); }

function ownerInstallation(config: FactoryConfig, core: CoreState | null | undefined): Installation {
  const root = resolve(config.root);
  return { installation: core?.installation.id ?? root, root, project: config.id, backend: 'i247' };
}

function schedulerLock(config: FactoryConfig) { return join(config.root, '.state', 'schedule.lock'); }

function clearGuards(state: CoreState, gone: Gone) {
  let changed = false;
  for (const key of ['schedule-loop', `process:${gone.pid}`]) {
    const guard = state.guards[key];
    if (guard?.pid !== gone.pid || !gone.absent && (gone.instance === undefined || guard.processInstance !== gone.instance)) continue;
    delete state.guards[key]; changed = true;
  }
  return changed;
}

function guardRetirement(guard: CoreState['guards'][string], previous?: Previous): Gone {
  if (previous && guard.pid === previous.owner.pid && guard.processInstance === previous.owner.instance) {
    return { pid: guard.pid, instance: guard.processInstance, absent: previous.absent };
  }
  const actual = processInstance(guard.pid);
  if (actual.state === 'dead') return { pid: guard.pid, instance: guard.processInstance, absent: true };
  if (guard.processInstance && actual.state === 'running' && actual.identity !== guard.processInstance) {
    return { pid: guard.pid, instance: guard.processInstance, absent: false };
  }
  return refuse('prior scheduler guard active or instance/liveness unknown');
}

function priorSchedulerGuards(state: CoreState, previous?: Previous) {
  return Object.entries(state.guards).filter(([key, guard]) => key === 'schedule-loop'
    || key === `process:${guard.pid}` && guard.source === 'Actual foreground schedule writer')
    .map(([, guard]) => guardRetirement(guard, previous));
}

function registerOwner(config: FactoryConfig, owner: Owner): CoreState['guards'] | undefined {
  return coreStore(config).update((state, save) => {
    if (!state) return;
    for (const gone of priorSchedulerGuards(state)) clearGuards(state, gone);
    const observedAt = new Date().toISOString();
    const guard = { pid: owner.pid, processInstance: owner.instance, observedAt, source: 'Actual foreground schedule writer' };
    const registered: CoreState['guards'] = { [`process:${owner.pid}`]: guard };
    if (owner.loop) registered['schedule-loop'] = { ...guard, source: 'Actual schedule loop startup' };
    Object.assign(state.guards, registered);
    state.recovery = { ...state.recovery, status: 'unknown', source: guard.source, at: null };
    save(state);
    return registered;
  });
}

function receiptRetirement(receipt: ScheduleObservation, instance: string, previous?: Previous): Gone | undefined {
  const pid = Number(receipt.schedulerId);
  if (previous && receipt.installationId === previous.owner.installation && pid === previous.owner.pid
    && receipt.processInstance === previous.owner.instance) return { pid, instance: receipt.processInstance, absent: previous.absent };
  const actual = processInstance(pid);
  if (actual.state === 'unknown') refuse('historical scheduler liveness unavailable');
  if (actual.state === 'running') {
    if (!receipt.processInstance) refuse('historical PID has no process-instance evidence');
    if (actual.identity === receipt.processInstance) {
      if (!previous && pid === process.pid && actual.identity === instance) return;
      return refuse('recorded survivor has no matching lock owner; verified live receipt conflicts with takeover');
    }
  }
  return { pid, instance: receipt.processInstance, absent: actual.state === 'dead' };
}

/** Classify all evidence before writing: a conflicting live instance blocks the entire takeover. */
function reconcileReceipts(config: FactoryConfig, instance: string, previous?: Previous) {
  coreStore(config).update((state, save) => {
    if (!state) return;
    const guards = priorSchedulerGuards(state, previous);
    const retired: { receipt: ScheduleObservation; gone: Gone }[] = [];
    for (const receipt of Object.values(state.schedules ?? {})) {
      if (receipt.backend !== 'i247' || receipt.enabled !== true || receipt.installationId !== state.installation.id) continue;
      const gone = receiptRetirement(receipt, instance, previous);
      if (gone) retired.push({ receipt, gone });
    }
    let changed = false;
    for (const guard of guards) changed = clearGuards(state, guard) || changed;
    for (const { receipt, gone } of retired) {
      Object.assign(receipt, { enabled: false, nextRunAt: null, availability: 'observed', observedAt: new Date().toISOString(),
        source: previous && receipt.processInstance === previous.owner.instance
          ? 'Verified previous scheduler instance gone during recovery' : 'Verified historical scheduler instance gone during recovery' });
      clearGuards(state, gone); changed = true;
    }
    if (changed) save(state);
  });
}

function previousOwner(path: string, identity: Installation): Previous {
  if (!existsSync(path)) return refuse('legacy lock has no instance-bound owner; earlier dead guards do not identify this lock');
  let owner: Owner;
  try { owner = ownerSchema.parse(JSON.parse(readFileSync(path, 'utf8'))); }
  catch { return refuse('unreadable scheduler owner'); }
  if (Object.entries(identity).some(([key, value]) => owner[key as keyof Owner] !== value)) refuse('foreign installation/backend owner');
  const actual = processInstance(owner.pid);
  if (actual.state === 'unknown') refuse('process instance/liveness unavailable');
  return { owner, absent: actual.state === 'dead', alive: actual.state === 'running' && actual.identity === owner.instance };
}

/** Observe the same lock and process identity used by admission without acquiring or recovering it. */
export function schedulerReadiness(config: FactoryConfig, core: CoreState | null, enabled: boolean) {
  const lock = schedulerLock(config);
  try {
    const info = lstatSync(lock, { throwIfNoEntry: false });
    if (!info) {
      if (!enabled) return { state: 'inactive' as const };
      const source = selectedConfigSource(config, 'invocation');
      const command = `i247 schedule loop --project ${config.id}${source ? ` --config '${source.replaceAll("'", "'\\''")}'` : ''}`;
      return { state: 'missing' as const, command, hint: `Scheduler is not running. Start it with ${command}` };
    }
    if (info.isDirectory() && previousOwner(join(lock, 'owner.json'), ownerInstallation(config, core)).alive) {
      return { state: 'owned' as const };
    }
  } catch { /* Unreadable or unverified ownership stays unknown. */ }
  return { state: 'unknown' as const, hint: `Scheduler status is unknown. Inspect the lock owner at ${lock}.` };
}

function survivor(previous: Previous | undefined, reuseLoop: boolean, dryRun: boolean): Survivor | undefined {
  if (!previous) return;
  const { owner } = previous;
  if (previous.alive) {
    if (reuseLoop && owner.loop && owner.dryRun === dryRun) return { kind: 'reused', pid: owner.pid,
      instance: owner.instance, installation: owner.installation, backend: owner.backend };
    return refuse('verified scheduler already active');
  }
  if (dryRun) return refuse('dry-run cannot retire a previous scheduler');
}

function owns(path: string, owner: Owner) {
  return ownerSchema.parse(JSON.parse(readFileSync(path, 'utf8'))).token === owner.token;
}

function retireOwnedReceipts(state: CoreState, owner: Owner) {
  const observedAt = new Date().toISOString();
  const running = [owner.installation, owner.backend, String(owner.pid), owner.instance, true, runnerPassSource];
  let changed = false;
  for (const receipt of Object.values(state.schedules ?? {})) {
    const observed = [receipt.installationId, receipt.backend, receipt.schedulerId, receipt.processInstance, receipt.enabled, receipt.source];
    if (!isDeepStrictEqual(observed, running)) continue;
    Object.assign(receipt, { enabled: false, nextRunAt: null, availability: 'observed', observedAt,
      source: owner.loop ? 'Actual foreground i247 schedule loop shutdown' : 'Actual foreground i247 schedule pass release' });
    changed = true;
  }
  return changed;
}

function ownerLease(config: FactoryConfig, directory: string, path: string, owner: Owner): SchedulerLease {
  let registered: CoreState['guards'] | undefined;
  return { kind: 'owned', register() {
    if (!owns(path, owner)) refuse('scheduler ownership changed before writer registration');
    registered = registerOwner(config, owner);
  }, release() {
    if (!owns(path, owner)) return;
    if (registered) coreStore(config).update((state, save) => {
      if (!state) return refuse('registered guard inventory disappeared; retain owner receipt');
      let changed = retireOwnedReceipts(state, owner);
      for (const [key, guard] of Object.entries(registered!)) {
        if (isDeepStrictEqual(state.guards[key], guard)) { delete state.guards[key]; changed = true; }
      }
      if (changed) save(state);
    });
    unlinkSync(path); rmdirSync(directory);
  } };
}

export function schedulerOwnership(config: FactoryConfig, reuseLoop?: false, dryRun?: boolean): SchedulerLease;
export function schedulerOwnership(config: FactoryConfig, reuseLoop: boolean, dryRun?: boolean): SchedulerLease | Survivor;
/** Reconnection shares the existing scheduler lock; no scheduler is spawned and no PID is signalled. */
export function schedulerOwnership(config: FactoryConfig, reuseLoop = false, dryRun = false): SchedulerLease | Survivor {
  const directory = join(config.root, '.state'); mkdirSync(directory, { recursive: true });
  const lock = schedulerLock(config), path = join(lock, 'owner.json');
  const release = acquireLock(join(directory, 'schedule.recovery.lock'), process.pid, pid => processInstance(pid).state !== 'dead');
  if (!release) return refuse('recovery admission busy; retry the same invocation');
  try {
    const actual = processInstance(process.pid);
    if (actual.state !== 'running') return refuse('current process instance unavailable');
    const core = coreStore(config).read();
    const identity = ownerInstallation(config, core);
    const previous = existsSync(lock) ? previousOwner(path, identity) : undefined;
    const reused = survivor(previous, reuseLoop, dryRun);
    if (reused) return reused;
    if (!dryRun) reconcileReceipts(config, actual.identity, previous);
    if (previous) { unlinkSync(path); rmdirSync(lock); }
    const owner = { ...identity, pid: process.pid, instance: actual.identity, loop: reuseLoop, dryRun, token: randomUUID() };
    mkdirSync(lock); writeFileSync(path, JSON.stringify(owner), { mode: 0o600 });
    return ownerLease(config, lock, path, owner);
  } finally { release(); }
}
