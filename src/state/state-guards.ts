import type { FactoryConfig } from '../config/config.js';
import { coreStore } from '../config/state/core-store.js';
import { VerbRefusal } from '../model/verb-refusal.js';

function observedStopped(pid: number) {
  try { process.kill(pid, 0); return false; }
  catch (error) { return (error as NodeJS.ErrnoException).code === 'ESRCH'; }
}

/** Explicit inventory cannot replace a still-active or unobserved process with a safer-looking PID. */
export function registerGuard(config: FactoryConfig, name: string, value: string, source: string) {
  const pid = Number(value), key = name.trim();
  if (!key || key === '__proto__' || !source.trim() || !Number.isSafeInteger(pid) || pid <= 0) throw new VerbRefusal('Guard registration requires name, positive PID and source provenance');
  try { process.kill(pid, 0); }
  catch { throw new VerbRefusal('Guard registration requires an observed live process before its controlled stop; missing evidence remains unknown'); }
  return coreStore(config).update((state, save) => {
    if (!state) throw new VerbRefusal('Initialize or restore managed state before guard registration');
    const previous = Object.hasOwn(state.guards, key) ? state.guards[key] : undefined;
    if (previous && previous.pid !== pid && !observedStopped(previous.pid)) throw new VerbRefusal('Previous guard active or unknown; observe its controlled stop before replacing this purpose');
    state.guards[key] = { pid, source, observedAt: new Date().toISOString() };
    state.recovery = { ...state.recovery, status: 'unknown', source: `Guard inventory changed: ${source}`, at: null };
    save(state);
    return { name: key, registered: state.guards[key], authority: 'No authority, liveness guarantee or permission to restart granted' };
  });
}

/** Called by the actual writer process. Only observed-dead process records are disposable. */
export function observeInvocation(config: FactoryConfig, source: string, newWork = false) {
  const store = coreStore(config);
  if (!store.read()) return { status: 'unknown', next: 'Explicitly initialize/restore installation state; no writer inventory inferred' };
  return store.update((state, save) => {
    if (!state) throw new VerbRefusal('State disappeared during writer admission; inspect and restore before retry');
    if (newWork && state.stop?.active) throw new VerbRefusal(`OWNER STOP active: ${state.stop.source}; record explicit OWNER resume before starting more work`);
    if (newWork && (state.lifecycle !== 'initialized' || state.recovery.hold)) throw new VerbRefusal('Installation recovery/initialization requires explicit OWNER resume before new work; no process was restarted');
    for (const [key, guard] of Object.entries(state.guards)) if (observedStopped(guard.pid)) delete state.guards[key];
    const key = `process:${process.pid}`;
    state.guards[key] = { pid: process.pid, source, observedAt: new Date().toISOString() };
    state.recovery = { ...state.recovery, status: 'unknown', source, at: null };
    save(state);
    return { status: 'registered', key, authority: 'Process observation only; no role, ownership or external completion granted' };
  });
}
