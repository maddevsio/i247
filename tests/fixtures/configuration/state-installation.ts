import { z } from 'zod';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, onTestFinished, vi } from 'vitest';
import { stringify } from 'yaml';
import { coreStore } from '../../../src/config/state/core-store.js';
import type { FactoryConfig } from '../../../src/config/config.js';
import type { CoreState } from '../../../src/config/state/state-schema.js';
import { readTrackedConfig } from '../../../src/config/tracked-config.js';
import { configuration } from '../config-fixture.js';
import { temporaryDirectory } from '../temp-directory.js';

export const resetReceipt = z.object({ snapshot: z.string() });

/** Real isolated single-project file and core store, with no external installation state. */
export function stateInstallation(id = 'consumer', filename = 'config.yaml') {
  const temp = temporaryDirectory('consumer-state-'); onTestFinished(temp.remove);
  const desired = configuration();
  desired.id = id; desired.root = join(temp.path, 'project'); mkdirSync(desired.root);
  desired.context = {}; desired.state.directory = join(temp.path, 'managed'); delete desired.operational;
  for (const role of Object.values(desired.roles)) role.context = [];
  const file = join(temp.path, filename); writeFileSync(file, stringify(desired));
  const config = readTrackedConfig(file), store = coreStore(config);
  return { temp, file, config, store };
}

export function initializedInstallation() {
  const s = stateInstallation();
  s.store.initialize();
  return s;
}

export function delegatedInstallation() {
  const s = initializedInstallation();
  s.config.topology.actors = Object.fromEntries(Object.keys(s.config.roles).map(role => [role,
    role === 'implementer' ? { placement: 'delegate', parent: 'coordinator' } : { placement: 'standalone' },
  ]));
  return s;
}

/** Interrupt the actual writer's directory admission after the preceding preview. */
export async function removeCoreBeforeAdmission(directory: string) {
  const mkdir = vi.mocked(mkdirSync), original = (await vi.importActual<typeof import('node:fs')>('node:fs')).mkdirSync;
  mkdir.mockImplementationOnce((...args) => {
    const result = original(...args);
    rmSync(join(directory, 'state.json'));
    return result;
  });
}

/** Observed stopped writer and reconciled external boundary, using the real core writer. */
export function stoppedInstallation() {
  const s = initializedInstallation();
  const originalKill = process.kill.bind(process);
  const kill = vi.spyOn(process, 'kill').mockImplementation((pid, signal) => {
    if (pid !== 112233) return originalKill(pid, signal);
    throw Object.assign(new Error('observed absent'), { code: 'ESRCH' });
  });
  onTestFinished(() => kill.mockRestore());
  s.store.update((state, save) => {
    state!.guards.writer = { pid: 112233, source: 'Observed before controlled stop', observedAt: new Date().toISOString() };
    state!.recovery = { hold: true, status: 'operator-reconciled', source: 'External boundary verified stopped', at: new Date().toISOString() };
    state!.stop = { active: true, source: 'OWNER STOP' }; save(state!);
  });
  return s;
}

/** Seed observed STOP and outstanding obligations through the real serialized core writer. */
export function seedStoppedObligations(config: FactoryConfig, pending: CoreState['pending'], source: string) {
  coreStore(config).update((state, save) => {
    state!.stop = { active: true, source };
    state!.pending = pending;
    save(state!);
  });
}

export function seedPendingObligation(store: ReturnType<typeof coreStore>, obligation: CoreState['pending'][number]) {
  store.update((state, save) => {
    state!.pending.push(obligation);
    save(state!);
  });
}

export function captureCoreFile(store: ReturnType<typeof coreStore>) {
  const path = join(store.directory, 'state.json');
  const original = readFileSync(path, 'utf8');
  return () => expect(readFileSync(path, 'utf8')).toBe(original);
}

export function expectOwnerStop(store: ReturnType<typeof coreStore>) {
  expect(store.read()?.stop).toEqual({ active: true, source: 'OWNER STOP' });
}
