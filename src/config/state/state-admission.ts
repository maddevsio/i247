import type { CoreState } from './state-schema.js';
import { VerbRefusal } from '../../model/verb-refusal.js';

/** Process absence must be observed for every registered writer/guard; missing inventory is unknown. */
export function requireStoppedWriters(state: Pick<CoreState, 'guards'>) {
  const guards = Object.values(state.guards);
  if (!guards.length) throw new VerbRefusal('Stopped installation unverified: writer/guard inventory absent; observe/register all local writers before reset');
  for (const guard of guards) {
    try { process.kill(guard.pid, 0); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ESRCH') continue; throw new VerbRefusal('Guard process evidence unknown; reset refused'); }
    throw new VerbRefusal(`Active writer/guard ${guard.pid}; reset refused`);
  }
 }

export function requireStopped(state: CoreState) {
  requireStoppedWriters(state);
  if (state.pending.length || state.application?.pending.length || state.configuration.pending.length) throw new VerbRefusal('External obligations pending; reconcile or explicitly hand off before destructive reset');
  if (state.recovery.status !== 'operator-reconciled') throw new VerbRefusal('External obligations unknown; record explicit stopped-installation reconciliation with source evidence before destructive maintenance');
}

