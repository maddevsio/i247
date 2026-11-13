import { renderConfigReference } from './config-reference-output.js';
import { readTrackedConfig } from './tracked-config.js';
import { readOperational, writeOperational } from './operational-store.js';
import { VerbRefusal } from '../cli/verb-refusal.js';
import type { CliContext } from '../cli/cli-input.js';
import { applyOperational, operationalValues, parseOperationalValue } from './operational-values.js';
import { authorize } from './authorization.js';
import { requireReleasedWriter } from '../github/writer-release.js';

export function runConfigCli({ values, positionals, output, write }: CliContext) {
  if (positionals[1] === 'reference') { write(renderConfigReference(values.format)); return; }
  if (!values.config) throw new VerbRefusal('config requires --config');
  const config = readTrackedConfig(values.config);
  const id = values.project!;
  operationalValues(config, id);
  const project = config.projects[id];
  const current = readOperational(config, id, values.config);
  let effective = applyOperational(config, id, current);
  if (positionals[1] === 'set') {
    if (!values.key || values.value === undefined || !values.role || !values.session) throw new VerbRefusal('config set requires --key --value --role --session');
    authorize(config, { role: values.role, sessionId: values.session }, 'github.update');
    if (values.role !== config.topology.coordinator && values.role !== 'supervisor') throw new VerbRefusal('Operational changes require coordinator or supervisor');
    requireReleasedWriter(project.githubReadiness?.testFixture === true, values.config, id);
    const change = { [values.key]: parseOperationalValue(values.value) };
    effective = applyOperational(effective, id, change);
    writeOperational(config, id, values.config, values.key, change[values.key], current);
    Object.assign(current, change);
  } else if (values.key || values.value !== undefined) throw new VerbRefusal('config show does not accept --key or --value');
  const result = { project: id, values: Object.entries(operationalValues(effective, id)).map(([key, value]) => ({
    key, value, source: Object.hasOwn(current, key) ? project.operational!.driver : 'tracked',
  })) };
  output(result, () => result.values.map(row => `${row.key}: ${JSON.stringify(row.value)} (${row.source})`).join('\n') + '\n');
}
