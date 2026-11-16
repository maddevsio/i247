import { loadConfig } from '../config/config-file.js';
import { applyConfig } from './config-application/apply.js';
import { taskFieldsDriver } from '../task-fields/task-fields-driver.js';
import { bootstrapLabels } from '../bootstrap/config-labels.js';
import type { FactoryConfig } from '../config/config.js';
import { renderConfigReference } from '../output/config-reference-output.js';
import { readTrackedConfig } from '../config/tracked-config.js';
import {
  readOperational,
  writeOperational,
  removeOperational,
} from '../config/operational-store.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import type { CliContext } from './cli-input.js';
import {
  applyOperational,
  operationalValues,
  parseOperationalValue,
} from '../config/operational-values.js';
import { deliveryExecution } from '../config/delivery-config.js';
import { ConfigValidationError, configProblem } from '../config/config-diagnostics.js';
import { authorize } from '../config/authorization.js';
import { requireReleasedWriter } from '../task/writer-release.js';

export function runConfigCli(context: CliContext) {
  const { values, positionals, output, write } = context;
  if (positionals[1] === 'reference') { write(renderConfigReference(values.format)); return; }
  if (!values.config) throw new VerbRefusal('config requires --config');
  if (positionals[1] === 'apply') return applyConfig(context, configForApply(values));
  if (positionals[1] === 'check') { checkConfig(values.config, output, values.project); return; }
  const config = readTrackedConfig(values.config);
  const id = values.project!;
  if (positionals[1] === 'labels') {
    if (!values.role || !values.session) throw new VerbRefusal('config labels requires --role --session');
    authorize(config, { role: values.role, sessionId: values.session }, 'github.update');
    requireReleasedWriter(config.projects[id].githubReadiness?.testFixture === true, values.config, id);
    const labels = bootstrapLabels(config.projects[id]);
    output({ labels }, () => `Configured labels ready: ${labels.join(', ')}\n`);
    return;
  }
  operationalValues(config, id);
  const project = config.projects[id];
  const current = readOperational(config, id, values.config);
  let effective = applyOperational(config, id, current);
  if (positionals[1] === 'set' || positionals[1] === 'unset') {
    effective = changeOperational(config, values, positionals[1] === 'unset', current);
  } else if (values.key || values.value !== undefined) throw new VerbRefusal('config show does not accept --key or --value');
  const delivery = deliveryExecution(effective.projects[id].delivery);
  const result = { project: id, values: Object.entries(operationalValues(effective, id)).filter(([, value]) => value !== undefined).map(([key, value]) => ({
    key, value, source: Object.hasOwn(current, key) ? project.operational!.driver : 'tracked',
  })), delivery: { strategy: delivery.strategy, batchMax: delivery.batchMax, configuredBatchMax: delivery.configuredMax } };
  output(result, () => result.values.map(row => `${row.key}: ${JSON.stringify(row.value)} (${row.source})`).join('\n')
    + `\ndelivery: ${delivery.strategy} · ${delivery.batchMax} per candidate CI${delivery.configuredMax === delivery.batchMax ? '' : ` (configured batch.max ${delivery.configuredMax})`}\n`);
}

function changeOperational(config: FactoryConfig, values: CliContext['values'], unset: boolean, current: Record<string, unknown>) {
  const id = values.project!;
  if (!values.key || !values.role || !values.session || (!unset && values.value === undefined)) throw new VerbRefusal('config set/unset requires --key --role --session; set also requires --value');
  if (unset && values.value !== undefined) throw new VerbRefusal('config unset does not accept --value');
  authorizeOperationalWriter(config, values);
  // Validate eligibility even for an absent override.
  const value = unset ? operationalValues(config, id)[values.key] : parseOperationalValue(values.value!);
  applyOperational(config, id, { [values.key]: value });
  const next = { ...current, [values.key]: value };
  if (unset) delete next[values.key];
  const effective = applyOperational(config, id, next);
  if (unset) removeOperational(config, id, values.config!, values.key, current);
  else writeOperational(config, id, values.config!, values.key, value, current);
  if (unset) delete current[values.key];
  else current[values.key] = value;
  return effective;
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
  requireReleasedWriter(config.projects[values.project!].githubReadiness?.testFixture === true, values.config!, values.project!);
}

function checkConfig(path: string, output: CliContext['output'], id?: string) {
  try {
    const config = readTrackedConfig(path);
    const project = id ? config.projects[id] : undefined;
    const catalog = project?.githubReadiness ? taskFieldsDriver(project).catalog(project.githubReadiness.repository) : null;
    if (catalog) {
      for (const [index, [, option]] of Object.entries(taskFieldsDriver(project!).priorityOptions(project!.priorities)).entries()) {
        if (catalog.field.options.filter(item => item.name === option).length !== 1) {
          configProblem(`projects.${id}.priorities[${index}].option`, `Native Priority option ${option} missing or ambiguous`, `Available options: ${catalog.field.options.map(item => item.name).join(', ')}`, catalog.field.options.map(item => item.name));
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
