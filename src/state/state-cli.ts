import { threadObservationAreas } from '../sensors/thread-observation/retention.js';
import { findingAreas } from '../findings/local-areas.js';
import { stateContext } from '../config/state/state-context.js';
import { resumeOwnerStop } from './state-resume.js';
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
import { migrateInstallation } from './state-migration.js';
import { exportState, restoreState } from './state-recovery.js';
import { bindingPlacementSchema } from '../config/state/state-schema.js';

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

function stateOperation(config: FactoryConfig, command: string, values: Values) {
  const operations: Record<string, () => unknown> = {
    status: () => inspectState(config, command), check: () => inspectState(config, command),
    initialize: () => initializeState(config, values),
    migrate: () => migrateInstallation(values.config!, values.apply === true, values.key ?? 'preserve-pins', values.value === 'remove-legacy-bindings'),
    clean: () => cleanState(config, values.apply === true, [...findingAreas(), ...threadObservationAreas()]),
    reset: () => resetState(config, values.key ?? '', values.apply ? values.value ?? '' : undefined, [...findingAreas(), ...threadObservationAreas()]),
    bind: () => registerBinding(config, values.key ?? '', values.value ?? '', values.text ?? '', bindingPlacement(values.placement)),
    resume: () => resumeOwnerStop(config, values.value ?? '', values.text ?? ''),
    reconcile: () => values.key ? resolveObligation(config, values.key, values.value ?? '', values.text ?? '') : reconcileExternal(config, values.value ?? '', values.text ?? ''),
    guard: () => registerGuard(config, values.key ?? '', values.value ?? '', values.text ?? ''),
    relocate: () => relocateState(values.config!, values.value ?? '', values.apply === true, values.text, [...findingAreas(), ...threadObservationAreas()]),
    import: () => importStateRecords(config, values.value, values.apply === true),
    restore: () => restoreState(config, values.value, values.apply === true, [...findingAreas(), ...threadObservationAreas()], values.text),
    export: () => exportState(config, values.value),
  };
  if (!Object.hasOwn(operations, command)) throw new VerbRefusal('Unknown state command; use state --help');
  return operations[command]();
}

/** Explicit maintenance only; reads never manufacture a missing installation. */
export function runStateCli({ values, positionals, output }: CliContext) {
  if (!values.config) throw new VerbRefusal('state requires --config or discovery');
  const config = readTrackedConfig(values.config);
  if (values.project) assertProject(config, values.project);
  const command = positionals[1];
  if (values.placement !== undefined && command !== 'bind') throw new VerbRefusal('Placement receipts are supported only by state bind');
  const preview = ['clean', 'reset', 'migrate', 'relocate', 'import', 'restore'].includes(command) && !values.apply;
  if (!['status', 'check'].includes(command) && !preview) {
    const actor = { role: values.role ?? '', sessionId: values.session ?? '' };
    authorize(config, actor, 'config.operational');
    if (command === 'migrate' && values.value === 'remove-legacy-bindings') authorize(config, actor, 'github.update');
    requireReleasedWriter(config.githubReadiness?.testFixture === true, values.config, config.id);
  }
  const result = stateOperation(config, command, values);
  output(result, () => JSON.stringify(result, null, 2) + '\n');
}
