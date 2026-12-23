import type { FactoryConfig } from '../config/config.js';
import { resolveBinding } from '../config/state/bindings.js';
import { coreStore } from '../config/state/core-store.js';
import { normalizeSession } from '../model/session.js';
import { orcaIntervalCron, orcaIntervalRestriction, transferSchedule } from '../config/schedule-config.js';
import { copyConfigSource } from '../config/source.js';
import { resolveScheduleDeclarations } from '../config/validation.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { step } from './start.js';

type ADE = 't3' | 'orca';

export function nativeStartup(config: FactoryConfig, backend: ADE, selector: string, forced = false) {
  const schedules = Object.entries(config.scheduling?.schedules ?? {});
  const other: ADE = backend === 't3' ? 'orca' : 't3';
  const disabled = schedules.flatMap(([id, row]) => row.backend === other && !row.enabled
    ? [{ id, backend: other, audience: row.audience }] : []);
  const mismatched = schedules.find(([, row]) => row.backend === other && row.enabled);
  if (mismatched) {
    const [id, row] = mismatched;
    return { disabled, refusal: { ...step('ade-schedule-mismatch',
      `Cannot start in ${backend}: enabled ${id} for ${row.audience.join(', ')} requires ${row.backend}.`,
      `Start in ${row.backend}, use backend: ade, or run startup --ade ${backend} --override-config-ade ${selector}.`), mismatch: { id, declaredBackend: other, selectedADE: backend, audience: row.audience } } };
  }
  const portable = schedules.filter(([, row]) => row.backend === 'ade' && row.enabled);
  return { disabled, refusal: portableConflict(config, portable, backend, selector, forced) };
}

function portableConflict(config: FactoryConfig, schedules: [string, NonNullable<FactoryConfig['scheduling']>['schedules'][string]][],
  backend: ADE, selector: string, forced: boolean) {
  if (!schedules.length && !forced) return;
  const conflict = foreignStandalone(config, backend);
  if (conflict) return step('ade-binding-conflict', conflict, `Inspect the existing bindings via i247 state status ${selector}.`);
  let state;
  try { state = coreStore(config).read(); }
  catch { return; } // Startup admission reports the unreadable installation before any host action.
  const receipts = Object.values(state?.schedules ?? {});
  for (const [id, row] of schedules) {
    const foreign = foreignBinding(config, row.owner, backend);
    if (foreign) return step('ade-binding-conflict', `${id}: ${foreign}`, `Inspect the existing binding via i247 state status ${selector}.`);
    const receipt = receipts.find(value => value.scheduleId === id && value.backend !== backend);
    if (receipt) return step('ade-schedule-conflict',
      `${id}: retained ${receipt.backend} timer ${receipt.schedulerId} conflicts with startup in ${backend}.`,
      `Inspect the existing timer via i247 schedule status ${selector}.`);
  }
}

function foreignStandalone(config: FactoryConfig, backend: ADE) {
  for (const [role, actor] of Object.entries(config.topology.actors)) {
    if (actor.placement !== 'standalone') continue;
    const conflict = foreignBinding(config, role, backend);
    if (conflict) return conflict;
  }
}

function foreignBinding(config: FactoryConfig, role: string, backend: ADE) {
  const binding = resolveBinding(config, role);
  const recorded = binding.registered && normalizeSession(binding.registered).backend;
  const configured = binding.session?.backend;
  const foreign = [recorded, configured].find(value => value && value !== backend);
  if (foreign) return `${role} is bound to ${foreign}; startup in ${backend} cannot use this binding.`;
}

export function projectConfigADE(config: FactoryConfig, backend: ADE) {
  if (!config.scheduling) return config;
  const schedules = Object.fromEntries(Object.entries(config.scheduling.schedules).map(([id, entry]) => {
    if (entry.backend === 'ade' || entry.backend === 'i247' || entry.backend === backend || !entry.enabled) return [id, entry];
    const transferred = transferSchedule(entry);
    if (!transferred) throw new VerbRefusal(`${id}: cannot transfer the ${entry.backend} binding to ${backend}. Use one standalone audience and a recurring prompt.`);
    if (backend === 'orca' && transferred.timing.kind === 'interval' && !orcaIntervalCron(transferred.timing.intervalSeconds)) {
      throw new VerbRefusal(`${id}: cannot transfer to Orca. ${orcaIntervalRestriction}`);
    }
    return [id, transferred];
  }));
  const result = copyConfigSource(config, { ...config, scheduling: { ...config.scheduling, schedules } });
  resolveScheduleDeclarations(result, schedules);
  return result;
}
