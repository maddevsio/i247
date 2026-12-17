import type { FactoryConfig } from './config.js';
import * as filesystem from 'node:fs';
import { inspectIgnore, localPath, runtimeStateDirectory } from './local-ignore.js';
import { githubExec } from '../github/process.js';
import { dirname, resolve } from 'node:path';

type Project = FactoryConfig;
import { z } from 'zod';
import { VerbRefusal } from '../model/verb-refusal.js';
import { operationalValues, parseOperationalValue } from './operational-values.js';

const operationalRecordSchema = z.record(z.string(), z.unknown());
const repositoryVariablesSchema = z.array(z.object({ name: z.string(), value: z.string() }));

function variableName(key: string) { return `I247_${key.replace(/[^a-z0-9]/gi, '_').toUpperCase()}`; }
function github(project: Project, args: string[], input?: string, suffix = '') {
  const repository = project.githubReadiness?.repository;
  if (!repository) throw new VerbRefusal('GitHub operational store requires githubReadiness.repository');
  try { return githubExec('gh', ['api', `repos/${repository}/actions/variables${suffix}`, ...args], { encoding: 'utf8', timeout: 30000, input }); }
  catch (error) {
    if (error instanceof VerbRefusal) throw error;
    throw new VerbRefusal('Operational GitHub store unavailable; check repository variable permissions, observe config show and explicitly retry');
  }
}
export function operationalFilePath(configPath: string, file: string) {
  return resolve(dirname(configPath), file);
}

export class OperationalFileLocationRefusal extends VerbRefusal {
  constructor(readonly local: string) {
    super('Operational file must be outside the project or under ignored .state/');
  }
}

export function readOperational(config: FactoryConfig, id: string, configPath: string, onFile?: (path: string) => void): Record<string, unknown> {
  const project = config;
  if (!project.operational) return {};
  if (project.operational.driver === 'file') {
    const path = operationalFilePath(configPath, project.operational.path);
    const local = localPath(project.root, path);
    if (local !== undefined && (!local.startsWith(`${runtimeStateDirectory}/`) || inspectIgnore(project.root, local, false).status !== 'ignored')) {
      throw new OperationalFileLocationRefusal(local);
    }
    onFile?.(path);
    return filesystem.existsSync(path) ? operationalRecordSchema.parse(parseOperationalValue(filesystem.readFileSync(path, 'utf8'))) : {};
  }
  const lines = github(project, ['--paginate', '--jq', '.variables[] | tojson']).trim();
  const variables = repositoryVariablesSchema.parse(lines ? lines.split('\n').map((line): unknown => JSON.parse(line)) : []);
  const keys = operationalValues(config, id);
  const names = new Map(Object.keys(keys).map(key => [variableName(key), key]));
  const values: Record<string, unknown> = {};
  for (const variable of variables) {
    const key = names.get(variable.name);
    if (key) values[key] = parseOperationalValue(variable.value);
    else if (variable.name.startsWith('I247_')) throw new VerbRefusal(`Unknown operational variable: ${variable.name}`);
  }
  return values;
}
