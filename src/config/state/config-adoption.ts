import { primaryRoot } from './state-path.js';
import { createHash } from 'node:crypto';
import type { FactoryConfig } from '../config.js';
import { coreStore } from './core-store.js';

export function desiredRevision(config: FactoryConfig) {
  return createHash('sha256').update(JSON.stringify({ ...config, root: primaryRoot(config.root) })).digest('hex');
}

/** Called at the real consumer boundary, never by announcement. */
export function acceptConfiguration(config: FactoryConfig, consumer: 'cli' | 'schedule-loop') {
  const store = coreStore(config);
  if (store.read()?.lifecycle !== 'initialized') return;
  store.update((state, save) => {
    if (!state) return;
    const revision = desiredRevision(config);
    state.configuration.desired = revision;
    state.configuration.accepted[consumer] = revision;
    save(state);
  });
}

export function adoptionReport(config: FactoryConfig) {
  const revision = desiredRevision(config);
  const { state, stateStatus } = adoptionState(config);
  const accepted = state?.configuration.accepted ?? {};
  return { desired: revision, stateStatus, consumers: [
    { consumer: 'cli', adoption: 'next-invocation', accepted: accepted.cli ?? null, status: accepted.cli === revision ? 'accepted' : accepted.cli ? 'pending' : 'unknown' },
    { consumer: 'schedule-loop', adoption: 'process-restart', accepted: accepted['schedule-loop'] ?? null, status: accepted['schedule-loop'] === revision ? 'accepted' : accepted['schedule-loop'] ? 'pending' : 'unknown' },
    { consumer: 'role-sessions', adoption: 'session-replacement', accepted: null, status: 'unknown' },
  ], hint: 'Announcements do not prove consumption. Active invocations/candidates retain snapshots. No process or session was restarted.' };
}

function adoptionState(config: FactoryConfig) {
  try {
    const state = coreStore(config).read();
    const pending = state && (state.maintenance || state.relocation || state.restoration);
    return { state, stateStatus: pending ? 'maintenance-pending' : state ? 'available' : 'missing' };
  } catch { return { state: undefined, stateStatus: 'unavailable; preserve originals and use state check/restore/import' }; }
}
