import type { FactoryConfig } from './config.js';
import { renderConfigReference } from './config-reference-output.js';
import { readTrackedConfig } from './tracked-config.js';
import { readOperational, writeOperational, removeOperational } from './operational-store.js';
import { VerbRefusal } from '../cli/verb-refusal.js';
import type { CliContext } from '../cli/cli-input.js';
import { applyOperational, operationalValues, parseOperationalValue } from './operational-values.js';
import { loadConfig } from './config-file.js';
import { ConfigValidationError } from './config-diagnostics.js';
import { authorize } from './authorization.js';
import { requireReleasedWriter } from '../github/writer-release.js';

export function runConfigCli({ values, positionals, output, write }: CliContext) {
  if (positionals[1] === 'reference') { write(renderConfigReference(values.format)); return; }
  if (!values.config) throw new VerbRefusal('config requires --config');
  if (positionals[1] === 'check') { checkConfig(values.config, output); return; }
  const config = readTrackedConfig(values.config);
  const id = values.project!;
  operationalValues(config, id);
  const project = config.projects[id];
  const current = readOperational(config, id, values.config);
  let effective = applyOperational(config, id, current);
  if (positionals[1] === 'set' || positionals[1] === 'unset') {
    effective = changeOperational(config, values, positionals[1] === 'unset', current);
  } else if (values.key || values.value !== undefined) throw new VerbRefusal('config show does not accept --key or --value');
  const result = { project: id, values: Object.entries(operationalValues(effective, id)).map(([key, value]) => ({
    key, value, source: Object.hasOwn(current, key) ? project.operational!.driver : 'tracked',
  })) };
  output(result, () => result.values.map(row => `${row.key}: ${JSON.stringify(row.value)} (${row.source})`).join('\n') + '\n');
}

function changeOperational(config: FactoryConfig, values: CliContext['values'], unset: boolean, current: Record<string, unknown>) {
  const id = values.project!;
  const project = config.projects[id];
  if (!values.key || !values.role || !values.session || (!unset && values.value === undefined)) throw new VerbRefusal('config set/unset requires --key --role --session; set also requires --value');
  if (unset && values.value !== undefined) throw new VerbRefusal('config unset does not accept --value');
  authorize(config, { role: values.role, sessionId: values.session }, 'github.update');
  authorize(config, { role: values.role, sessionId: values.session }, 'config.operational');
  requireReleasedWriter(project.githubReadiness?.testFixture === true, values.config!, id);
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

function checkConfig(path: string, output: CliContext['output']) {
  try {
    loadConfig(path);
    output({ valid: true, problems: [] }, () => `Config valid: ${path}\n`);
  } catch (error) {
    if (!(error instanceof ConfigValidationError)) throw error;
    output({ valid: false, problems: error.problems }, () => `${error.message}\n`);
    process.exitCode = 2;
  }
}
