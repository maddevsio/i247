import type { FactoryConfig } from './config.js';
import * as filesystem from 'node:fs';
import { spawnSync } from 'node:child_process';
import { stringify } from 'yaml';
import { githubExec } from '../github/github-process.js';
import { dirname, resolve, relative } from 'node:path';

type Project = FactoryConfig['projects'][string];
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { VerbRefusal } from '../model/verb-refusal.js';
import { operationalValues, parseOperationalValue } from './operational-values.js';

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
function filePath(project: Project, configPath: string, file: string) {
  const path = resolve(dirname(configPath), file);
  const local = relative(project.root, path);
  // A dedicated ignored directory or a location outside the project keeps values out of source control.
  if (!local.startsWith('../')) {
    const ignored = spawnSync('git', ['-C', project.root, 'check-ignore', '--quiet', '--', local], { encoding: 'utf8' });
    if (!local.startsWith('.state/') || ignored.status !== 0) throw new VerbRefusal('Operational file must be outside the project or under ignored .state/');
  }
  return path;
}

export function readOperational(config: FactoryConfig, id: string, configPath: string): Record<string, unknown> {
  const project = config.projects[id];
  if (!project.operational) return {};
  if (project.operational.driver === 'file') {
    const path = filePath(project, configPath, project.operational.path);
    return filesystem.existsSync(path) ? z.record(z.string(), z.unknown()).parse(parseOperationalValue(filesystem.readFileSync(path, 'utf8'))) : {};
  }
  const lines = github(project, ['--paginate', '--jq', '.variables[] | tojson']).trim();
  const variables = z.array(z.object({ name: z.string(), value: z.string() })).parse(lines ? lines.split('\n').map(line => JSON.parse(line)) : []);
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

export function writeOperational(config: FactoryConfig, id: string, configPath: string, key: string, value: unknown, current: Record<string, unknown>) {
  const project = config.projects[id];
  if (!project.operational) throw new VerbRefusal('No operational store configured');
  if (project.operational.driver === 'github-variables') {
    const name = variableName(key);
    const endpoint = Object.hasOwn(current, key) ? `/${name}` : '';
    const method = endpoint ? 'PATCH' : 'POST';
    // The shared transport accounts and sanitizes writes; uncertain writes require an explicit retry.
    github(project, ['--method', method, '--input', '-'], JSON.stringify({ name, value: JSON.stringify(value) }), endpoint);
    return;
  }
  persistFile(project, configPath, { ...current, [key]: value });
}

export function removeOperational(config: FactoryConfig, id: string, configPath: string, key: string, current: Record<string, unknown>) {
  const project = config.projects[id];
  if (!project.operational) throw new VerbRefusal('No operational store configured');
  if (!Object.hasOwn(current, key)) return;
  if (project.operational.driver === 'github-variables') {
    github(project, ['--method', 'DELETE'], undefined, `/${variableName(key)}`);
    return;
  }
  const remaining = { ...current };
  delete remaining[key];
  persistFile(project, configPath, remaining);
}

function persistFile(project: Project, configPath: string, values: Record<string, unknown>) {
  const path = filePath(project, configPath, (project.operational as { path: string }).path);
  filesystem.mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    filesystem.writeFileSync(temporary, stringify(values), { flag: 'wx', mode: 0o600 });
    filesystem.renameSync(temporary, path);
  } finally { filesystem.rmSync(temporary, { force: true }); }
}
