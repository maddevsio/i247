import { threadObservationAreas } from '../sensors/thread-observation/retention.js';
import { findingAreas } from '../findings/local-areas.js';
import { stateContext } from '../config/state/state-context.js';
import { workReceipts } from './work-receipts.js';
import { resumeOwnerStop, setOwnerStop } from './state-resume.js';
import { importStateRecords } from './state-import.js';
import { reconcileExternal, resolveObligation } from './state-reconciliation.js';
import { relocateState } from './state-relocation.js';
import { registerGuard } from './state-guards.js';
import type { CliContext } from '../cli/cli-input.js';
import type { FactoryConfig } from '../config/config.js';
import { readTrackedConfig } from '../config/tracked-config.js';
import { assertProject } from '../config/project-identity.js';
import { authorize } from '../config/authorization.js';
import { requireReleasedWriter } from '../task/writer-release.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { coreStore } from '../config/state/core-store.js';
import { directoryHealth } from './directory-health.js';
import { cleanState, resetState } from './state-maintenance.js';
import { registerBinding, resolveBinding } from '../config/state/bindings.js';
import { exportState, restoreState } from './state-recovery.js';
import { bindingPlacementSchema } from '../config/state/state-schema.js';
import { renderStateHealth, renderStateRestore, renderStateRelocation } from './state-text.js';

type Values = CliContext['values'];

function inspectState(config: FactoryConfig, command: string) {
  const health = directoryHealth(config, [...findingAreas(), ...threadObservationAreas()]);
  if (command === 'check' && !health.valid) process.exitCode = 2;
  return { ...health, operational: stateContext(config), bindings: ['supervision', 'delivery-authority', ...Object.keys(config.roles)].map(key => resolveBinding(config, key)),
    inventory: { core: 'state.json: identity, adoption, bindings, STOP, pending and bounded handovers',
      legacyApplication: '.state/config-application: retained migration sources; state.json is the sole application writer',
      runtimeRemaining: '.state delivery queue, publication journals, throttling and schedule receipts: not yet migrated',
      disposable: 'dist, coverage, node_modules, capacity cache: not installation truth', external: 'GitHub task/PR BODY, checks and reviews remain canonical' } };
}

function initializeState(config: FactoryConfig, values: Values) {
  if (values.value !== `acknowledge-unknown:${config.id}`) throw new VerbRefusal(`Initialization cannot reconstruct local-only data or STOP/obligations: use --value acknowledge-unknown:${config.id}, or restore/import a snapshot`);
  return coreStore(config).initialize();
}

/** Decode transport only; the owning placement schema and binding writer validate the receipt. */
function bindingPlacement(input: unknown) {
  if (input === undefined) return undefined;
  if (typeof input === 'string') {
    try { input = JSON.parse(input); }
    catch { throw new VerbRefusal('Invalid placement receipt JSON; supply the actual host placement observation'); }
  }
  const result = bindingPlacementSchema.safeParse(input);
  if (!result.success) throw new VerbRefusal(`Invalid placement receipt: ${result.error.issues.map(issue => issue.path.join('.')).join(', ')}; inspect state --schema`);
  return result.data;
}

function stateOperation(config: FactoryConfig, command: string, values: Values, output: CliContext['output']) {
  const areas = () => [...findingAreas(), ...threadObservationAreas()];
  const value = values.value ?? '', key = values.key ?? '', source = values.text ?? '', apply = values.apply === true;
  const emit = <T>(result: T, render: (result: T) => (string | undefined)[]) => output(result, () => render(result).filter(Boolean).join('\n') + '\n');
  const inspect = () => emit(inspectState(config, command), result => renderStateHealth(command, result));
  const operations: Record<string, () => void> = {
    status: inspect, check: inspect,
    initialize: () => emit(initializeState(config, values), row => [
      `State initialize: ${row.initialized ? 'initialized' : 'already initialized'} · ${row.state.installation.directory}`,
      ...row.loss ? [row.loss] : [],
    ]),
    clean: () => emit(cleanState(config, apply, areas()), row => [
      `State clean: ${row.applied ? 'applied' : 'preview'} · ${row.selected.length} selected · ${row.removed.length} removed · ${row.preserved.length} preserved`,
      ...(row.applied ? row.removed : row.selected), ...row.violations,
    ]),
    reset: () => emit(resetState(config, key, values.apply ? value : undefined, areas()), row => [
      `State reset: ${row.applied ? 'applied' : 'preview'} · ${row.selection}`,
      `Snapshot: ${row.snapshot}`, `Pending obligations: ${row.pending.length}`, row.losses, row.snapshotRetention,
    ]),
    bind: () => emit(registerBinding(config, key, value, source, bindingPlacement(values.placement)), row => [
      `State bind: ${row.key} → ${row.registered.threadId}${row.pinned ? ' · configuration pin remains authoritative' : ''}`,
    ]),
    stop: () => emit(setOwnerStop(config, value, source), row => [
      `State stop: OWNER STOP recorded · ${row.obligations.length} pending obligations · processes and sessions unchanged`,
    ]),
    resume: () => emit(resumeOwnerStop(config, value, source), row => [
      `State resume: OWNER resume recorded · ${row.obligations.length} pending obligations · processes and sessions unchanged`,
    ]),
    reconcile: () => key
      ? emit(resolveObligation(config, key, value, source), row => [
        `State reconcile: ${row.resolution.id} · ${row.resolution.disposition}${row.alreadyRecorded ? ' · already recorded' : ''}`,
      ])
      : emit(reconcileExternal(config, value, source), row => [`State reconcile: ${row.status.status}`, row.basis]),
    guard: () => emit(registerGuard(config, key, value, source), row => [
      `State guard: ${row.name} · PID ${row.registered.pid} recorded`, row.authority,
    ]),
    relocate: () => emit(relocateState(values.config!, value, apply, values.text, areas()), renderStateRelocation),
    import: () => emit(importStateRecords(config, values.value, apply), row => [
      `State import: ${'alreadyImported' in row ? 'already imported' : importMode(row.applied)} · ${row.source}`,
      `Observed records: ${row.bindings.length} bindings · ${row.handovers.length} handovers · ${row.pending.length} pending obligations`,
    ]),
    restore: () => emit(restoreState(config, values.value, apply, areas(), values.text), renderStateRestore),
    'work-import': () => emit(workReceipts(config, key, value, workSelection(values)), rows => [`State work-import: ${rows.length} recovered checkpoint(s)`]),
    'work-read': () => emit(workReceipts(config, value), rows => rows.map(row => `#${row.issue} · PR #${row.pr} · ${row.head} · ${row.decisions.length} decision(s)`)),
    export: () => emit(exportState(config, values.value), row => [`State export: ${row.exported}`]),
  };
  if (!Object.hasOwn(operations, command)) throw new VerbRefusal('Unknown state command; use state --help');
  operations[command]();
}

/** Explicit maintenance only; reads never manufacture a missing installation. */
export function runStateCli({ values, positionals, output }: CliContext) {
  if (!values.config) throw new VerbRefusal('state requires --config or discovery');
  const config = readTrackedConfig(values.config);
  if (values.project) assertProject(config, values.project);
  const command = positionals[1];
  if (values.placement !== undefined && command !== 'bind') throw new VerbRefusal('Placement receipts are supported only by state bind');
  const preview = ['clean', 'reset', 'relocate', 'import', 'restore'].includes(command) && !values.apply;
  if (!['status', 'check'].includes(command) && !preview) {
    const actor = { role: values.role ?? '', sessionId: values.session ?? '' };
    authorize(config, actor, 'config.operational');
    requireReleasedWriter(config.githubReadiness?.testFixture === true, values.config);
  }
  stateOperation(config, command, values, output);
}

function workSelection(values: Values) {
  if (values.pr === undefined && values.sha === undefined) return undefined;
  return { pr: values.pr, sha: values.sha };
}

function importMode(applied: boolean): string {
  return applied ? 'applied' : 'preview';
}
