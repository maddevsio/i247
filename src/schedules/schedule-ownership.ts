import { existsSync, mkdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { FactoryConfig } from '../config/config.js';
import { coreStore } from '../config/state/core-store.js';
import type { CoreState, ScheduleObservation } from '../config/state/state-schema.js';
import { acquireLock } from '../platform/node-lock.js';
import { processInstance } from '../platform/process-instance.js';
import { VerbRefusal } from '../model/verb-refusal.js';

const ownerSchema = z.strictObject({ installation: z.string(), root: z.string(), project: z.string(), backend: z.literal('i247'),
  pid: z.number().int().positive(), instance: z.string().min(1), loop: z.boolean(), dryRun: z.boolean(), token: z.uuid() });
type Owner = z.infer<typeof ownerSchema>;
export type SchedulerLease = { kind: 'owned'; release: () => void };
type Survivor = { kind: 'reused'; pid: number; instance: string; installation: string; backend: 'i247' };

function refuse(detail: string): never { throw new VerbRefusal(`Schedule overlap or unknown ownership: ${detail}; preserve evidence and reconcile explicitly`); }

function clearSchedulerGuards(state: CoreState, pid: number) {
  for (const key of ['schedule-loop', `process:${pid}`]) if (state.guards[key]?.pid === pid) delete state.guards[key];
}

function disableReceipt(receipt: ScheduleObservation, source: string) {
  Object.assign(receipt, { enabled: false, nextRunAt: null, availability: 'observed', source, observedAt: new Date().toISOString() });
}

function retire(config: FactoryConfig, pid: number) {
  coreStore(config).update((state, save) => {
    if (!state) return;
    clearSchedulerGuards(state, pid);
    for (const receipt of Object.values(state.schedules ?? {})) {
      if (receipt.backend !== 'i247' || receipt.schedulerId !== String(pid)) continue;
      disableReceipt(receipt, 'Verified previous scheduler instance gone during recovery');
    }
    save(state);
  });
}

/** A clean exit can remove the lock while leaving the last enabled readback behind. */
function reconcileReceipts(config: FactoryConfig, instance: string) {
  coreStore(config).update((state, save) => {
    if (!state) return;
    let changed = false;
    for (const receipt of Object.values(state.schedules ?? {})) {
      if (receipt.backend !== 'i247' || receipt.enabled !== true || receipt.installationId !== state.installation.id) continue;
      const pid = Number(receipt.schedulerId), actual = processInstance(pid);
      if (actual.state === 'unknown') refuse('historical scheduler liveness unavailable');
      if (actual.state === 'running') {
        if (!receipt.processInstance) refuse('historical PID has no process-instance evidence');
        if (actual.identity === receipt.processInstance) {
          if (pid === process.pid && actual.identity === instance) continue;
          refuse('recorded survivor has no matching lock owner');
        }
      }
      disableReceipt(receipt, 'Verified historical scheduler instance gone during recovery'); changed = true;
      clearSchedulerGuards(state, pid);
    }
    if (changed) save(state);
  });
}

function previousOwner(config: FactoryConfig, path: string, identity: Pick<Owner, 'installation' | 'root' | 'project' | 'backend'>) {
  if (!existsSync(path)) {
    const core = coreStore(config).read();
    const pids = new Set([core?.guards['schedule-loop']?.pid,
      ...Object.values(core?.guards ?? {}).filter(value => value.source === 'Actual foreground schedule writer').map(value => value.pid),
      ...Object.values(core?.schedules ?? {}).filter(value => value.backend === 'i247' && value.enabled === true).map(value => Number(value.schedulerId))]);
    pids.delete(undefined);
    if (!pids.size || [...pids].some(pid => processInstance(pid!).state !== 'dead')) refuse('legacy lock has no verifiable dead owner');
    return { pid: [...pids][0]!, pids: [...pids] as number[], alive: false as const, loop: false, dryRun: false };
  }
  let owner: Owner;
  try { owner = ownerSchema.parse(JSON.parse(readFileSync(path, 'utf8'))); }
  catch { return refuse('unreadable scheduler owner'); }
  if (Object.entries(identity).some(([key, value]) => owner[key as keyof Owner] !== value)) refuse('foreign installation/backend owner');
  const actual = processInstance(owner.pid);
  if (actual.state === 'unknown') refuse('process instance/liveness unavailable');
  return { ...owner, pids: [owner.pid], alive: actual.state === 'running' && actual.identity === owner.instance };
}

function reconcileOwner(config: FactoryConfig, previous: ReturnType<typeof previousOwner>, reuseLoop: boolean, dryRun: boolean): Survivor | undefined {
  if (previous.alive) {
    if (reuseLoop && previous.loop && previous.dryRun === dryRun) return { kind: 'reused', pid: previous.pid,
      instance: previous.instance, installation: previous.installation, backend: previous.backend };
    return refuse('verified scheduler already active');
  }
  if (dryRun) return refuse('dry-run cannot retire a previous scheduler');
  for (const pid of previous.pids) retire(config, pid);
}

function releaseOwner(directory: string, path: string, token: string) {
  const owner = ownerSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
  if (owner.token !== token) return;
  unlinkSync(path); rmdirSync(directory);
}

export function schedulerOwnership(config: FactoryConfig, reuseLoop?: false, dryRun?: boolean): SchedulerLease;
export function schedulerOwnership(config: FactoryConfig, reuseLoop: boolean, dryRun?: boolean): SchedulerLease | Survivor;
/** Reconnection shares the existing scheduler lock; no scheduler is spawned and no PID is signalled. */
export function schedulerOwnership(config: FactoryConfig, reuseLoop = false, dryRun = false): SchedulerLease | Survivor {
  const directory = join(config.root, '.state'); mkdirSync(directory, { recursive: true });
  const lock = join(directory, 'schedule.lock'), path = join(lock, 'owner.json');
  const release = acquireLock(join(directory, 'schedule.recovery.lock'));
  if (!release) return refuse('recovery admission busy; retry the same invocation');
  try {
    const actual = processInstance(process.pid);
    if (actual.state !== 'running') return refuse('current process instance unavailable');
    const core = coreStore(config).read();
    const identity = { installation: core?.installation.id ?? resolve(config.root), root: resolve(config.root), project: config.id, backend: 'i247' as const };
    if (existsSync(lock)) {
      const previous = previousOwner(config, path, identity);
      const survivor = reconcileOwner(config, previous, reuseLoop, dryRun);
      if (survivor) return survivor;
      if (existsSync(path)) unlinkSync(path);
      rmdirSync(lock);
    }
    if (!dryRun) reconcileReceipts(config, actual.identity);
    const owner = { ...identity, pid: process.pid, instance: actual.identity, loop: reuseLoop, dryRun, token: randomUUID() };
    mkdirSync(lock); writeFileSync(path, JSON.stringify(owner), { mode: 0o600 });
    return { kind: 'owned', release: () => releaseOwner(lock, path, owner.token) };
  } finally { release(); }
}
