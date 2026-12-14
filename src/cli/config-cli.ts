import { observeDeliveryTarget } from '../github/delivery-target.js';
import { github } from '../pr/observation.js';
import { assertProject } from '../config/project-identity.js';
import { acceptConfiguration, adoptionReport } from '../config/state/config-adoption.js';
import { taskFieldsDriver } from '../task-fields/driver.js';
import { bootstrapLabels } from '../bootstrap/config-labels.js';
import type { FactoryConfig } from '../config/config.js';
import { renderConfigReference } from '../output/config-reference-output.js';
import { readTrackedConfig } from '../config/tracked-config.js';
import { loadConfig } from '../config/file.js';
import { writeDesired } from '../config/desired-config.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import type { CliContext } from './input.js';
import { applyConfig } from './config-application/apply.js';
import {
  operationalValues,
  parseOperationalValue,
} from '../config/operational-values.js';
import { deliveryExecution } from '../config/delivery-config.js';
import { ConfigValidationError, configProblem } from '../config/diagnostics.js';
import { authorize } from '../config/authorization.js';
import { requireReleasedWriter } from '../task/writer-release.js';
import { scheduleStatus } from '../schedules/schedule-observations.js';
import { renderScheduleHealth } from '../schedules/schedule-health.js';
import { renderConfigAdoption } from './config-adoption-text.js';

export function runConfigCli(context: CliContext) {
  const { values, positionals, output, write } = context;
  if (positionals[1] === 'reference') { write(renderConfigReference(values.format)); return; }
  if (!values.config) throw new VerbRefusal('config requires --config');
  if (positionals[1] === 'apply') return applyConfig(context, configForApply(values));
  if (positionals[1] === 'status') return configStatus(values.config, values.project, output);
  if (positionals[1] === 'delivery-target') return showDeliveryTarget(values.config, output);
  if (positionals[1] === 'check') { checkConfig(values.config, output, values.native === true); return; }
  const config = readTrackedConfig(values.config);
  const id = values.project!;
  assertProject(config, id);
  if (positionals[1] === 'labels') {
    if (!values.role || !values.session) throw new VerbRefusal('config labels requires --role --session');
    authorize(config, { role: values.role, sessionId: values.session }, 'github.update');
    requireReleasedWriter(config.githubReadiness?.testFixture === true, values.config);
    const labels = bootstrapLabels(config);
    output({ labels }, () => `Configured labels ready: ${labels.join(', ')}\n`);
    return;
  }
  operationalValues(config, id);
  let effective = config;
  if (positionals[1] === 'set' || positionals[1] === 'unset') {
    effective = changeDesired(config, values, positionals[1] === 'unset');
  } else if (values.key || values.value !== undefined) throw new VerbRefusal('config show does not accept --key or --value');
  showConfig(config, effective, id, output);
}

function showDeliveryTarget(path: string, output: CliContext['output']) {
  const config = readTrackedConfig(path);
  if (!config.githubReadiness) throw new VerbRefusal('config delivery-target requires project GitHub readiness');
  const target = observeDeliveryTarget(`repos/${config.githubReadiness.repository}`, github, config.delivery.targetBranch);
  output(target, () => `${target.ref}\n`);
}

function showConfig(config: FactoryConfig, effective: FactoryConfig, id: string, output: CliContext['output']) {
  const delivery = deliveryExecution(effective.delivery);
  const targetBranch = effective.delivery.targetBranch ?? ':default';
  const result = { project: id, legacyOverlay: config.operational ? { driver: config.operational.driver, status: 'migration-required' } : null, values: Object.entries(operationalValues(effective, id)).filter(([, value]) => value !== undefined).map(([key, value]) => ({
    key, value, source: 'desired-config',
  })), delivery: { strategy: delivery.strategy, targetBranch, batchMax: delivery.batchMax, configuredBatchMax: delivery.configuredMax }, schedules: scheduleStatus(effective) };
  output(result, () => result.values.map(row => `${row.key}: ${JSON.stringify(row.value)} (${row.source})`).join('\n')
    + `\ndelivery: ${delivery.strategy} · target ${targetBranch} · ${delivery.batchMax} per candidate CI${delivery.configuredMax === delivery.batchMax ? '' : ` (configured batch.max ${delivery.configuredMax})`}\n${renderScheduleHealth(result.schedules)}\n`);
}

function changeDesired(config: FactoryConfig, values: CliContext['values'], unset: boolean) {
  if (!values.key || !values.role || !values.session || (!unset && values.value === undefined)) throw new VerbRefusal('config set/unset requires --key --role --session; set also requires --value');
  if (unset && values.value !== undefined) throw new VerbRefusal('config unset does not accept --value');
  authorizeOperationalWriter(config, values);
  if (config.operational) throw new VerbRefusal('Legacy immediate operational overlay configured; explicitly migrate its values before editing desired configuration');
  writeDesired(values.config!, values.key, unset ? undefined : parseOperationalValue(values.value!), unset);
  return readTrackedConfig(values.config!);
}

function configForApply(values: CliContext['values']) {
  if (!values.role || !values.session || values.value !== undefined) throw new VerbRefusal('config apply requires --role --session and accepts no --value');
  let config;
  try { config = loadConfig(values.config!); }
  catch { throw new VerbRefusal('Invalid or unavailable configuration; application state unchanged'); }
  operationalValues(config, values.project!);
  authorizeOperationalWriter(config, values);
  return config;
}

/** Apply and set/unset share the same trusted released operational-writer boundary. */
function authorizeOperationalWriter(config: FactoryConfig, values: CliContext['values']) {
  const actor = { role: values.role!, sessionId: values.session! };
  authorize(config, actor, 'github.update');
  authorize(config, actor, 'config.operational');
  requireReleasedWriter(config.githubReadiness?.testFixture === true, values.config!, 'desired-config');
  if (adoptionReport(config).stateStatus === 'available') acceptConfiguration(config, 'cli');
}

function checkConfig(path: string, output: CliContext['output'], native: boolean) {
  try {
    const config = readTrackedConfig(path);
    const project = native ? config : undefined;
    const catalog = project?.githubReadiness ? taskFieldsDriver(project).catalog(project.githubReadiness.repository) : null;
    if (catalog) {
      for (const [index, [, option]] of Object.entries(taskFieldsDriver(project!).priorityOptions(project!.priorities)).entries()) {
        if (catalog.field.options.filter(item => item.name === option).length !== 1) {
          configProblem(`priorities[${index}].option`, `Native Priority option ${option} missing or ambiguous`, `Available options: ${catalog.field.options.map(item => item.name).join(', ')}`, catalog.field.options.map(item => item.name));
        }
      }
    }
    const options = catalog?.field.options.map(item => item.name);
    output({ valid: true, problems: [], options }, () => `Config valid: ${path}\n${options ? 'Native Priority options: ' + options.join(', ') + '\n' : ''}`);
  } catch (error) {
    if (!(error instanceof ConfigValidationError)) throw error;
    output({ valid: false, problems: error.problems }, () => `${error.message}\n`);
    process.exitCode = 2;
  }
}

function configStatus(path: string, id: string | undefined, output: CliContext['output']) {
  const selected = readTrackedConfig(path);
  if (id) assertProject(selected, id);
  const report = { ...adoptionReport(selected), schedules: scheduleStatus(selected) };
  output(report, () => [...renderConfigAdoption(report), renderScheduleHealth(report.schedules)].filter(Boolean).join('\n') + '\n');
}
