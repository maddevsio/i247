import type { stateContext } from '../config/state/state-context.js';
import type { directoryHealth } from './directory-health.js';
import type { restoreState } from './state-recovery.js';
import type { relocateState } from './state-relocation.js';

type Health = ReturnType<typeof directoryHealth> & { operational: ReturnType<typeof stateContext> };

export function renderStateHealth(command: string, { valid, count, directory, violations, initialized, operational }: Health) {
  const summary = `State ${command}: ${valid ? 'OK' : 'FAILED'} · ${count} ${count === 1 ? 'file' : 'files'} checked`;
  const details = command === 'status' ? [`Directory: ${directory} · ${initialized ? 'initialized' : 'uninitialized'}`, ...operationalStatus(operational)] : [];
  return [summary, ...details, ...violations];
}

function operationalStatus(operational: Health['operational']) {
  if (!operational.recovery) return [`Operational state: ${operational.status}`, operational.next];
  return [
    `OWNER STOP: ${stopLabel(operational.stop?.active)} · recovery: ${operational.recovery.status}${operational.recovery.hold ? ' (hold)' : ''}`,
    `Pending obligations: ${operational.pending.length} · handovers: ${operational.handovers}`,
    ...operational.maintenance ? ['Maintenance pending. Resume the recorded operation before starting new work.'] : [],
  ];
}

export function renderStateRelocation(row: ReturnType<typeof relocateState>) {
  if (row.alreadySelected) return [`State relocate: already selected · ${row.directory}`];
  if (row.applied) return [`State relocate: applied · ${row.directory}`, `Snapshot: ${row.snapshot}`];
  return [`State relocate: preview · ${row.from} → ${row.to}`, `Snapshot: ${row.snapshot}`, row.required];
}

export function renderStateRestore(row: ReturnType<typeof restoreState>) {
  if ('restoredFiles' in row) return [`State restore: applied · core and ${row.restoredFiles.length} additional files from ${row.source}`, row.next];
  if (row.files) return [`State restore: preview · ${row.source} · files: ${row.files.length}`, row.losses, row.required];
  return [`State restore: already restored · ${row.source}`];
}

function stopLabel(active: boolean | undefined): string {
  if (active === undefined) return 'unknown';
  return active ? 'active' : 'cleared';
}
