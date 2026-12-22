import type { stateContext } from '../config/state/context.js';
import type { directoryHealth } from './directory-health.js';
import type { restoreState } from './recovery.js';
import type { relocateState } from './relocation.js';
import { renderMissingState, type missingStateGuidance } from './missing-guidance.js';

type Health = Pick<ReturnType<typeof directoryHealth>, 'valid' | 'count' | 'directory' | 'violations' | 'initialized'> & { operational: ReturnType<typeof stateContext>; missingState?: ReturnType<typeof missingStateGuidance>; next?: string };

export function renderStateHealth(command: string, { valid, count, directory, violations, initialized, operational, missingState, next }: Health) {
  const summary = `State ${command}: ${valid ? 'OK' : 'FAILED'} · ${count} ${count === 1 ? 'file' : 'files'} checked`;
  if (command !== 'status') return [summary, ...violations];
  const details = [summary, ...violations, `Directory: ${directory} · ${initialized ? 'initialized' : 'uninitialized'}`];
  if (operational.recovery) return [...details, ...operationalStatus(operational), next && `Next: ${next}`];
  return [...details, `Operational state: ${operational.status}`, renderMissingState(missingState!)];
}

function operationalStatus(operational: Extract<Health['operational'], { recovery: unknown }>) {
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
