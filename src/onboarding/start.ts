import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig } from '../config/config-file.js';
import type { CliContext } from '../cli/cli-input.js';
import { cliCommand } from '../runtime/cli-command.js';
import { taskFieldsDriver } from '../task-fields/task-fields-driver.js';
import { probe, quote } from './process.js';
import { startupFactory } from './startup-factory.js';
import type { FactoryConfig } from '../config/config.js';

export interface StartupStep {
  step: string; checked: string; next: string; prompt?: string;
  hostAction?: { tool: 't3_thread_launch'; role: string; profile: FactoryConfig['profiles'][string];
    clientRequestId: string; bindingKey: string; root: string };
}
export const step = (name: string, checked: string, next: string): StartupStep => ({ step: name, checked, next });

/** Stop at the first missing prerequisite; never perform the suggested action. */
export function inspectStartup(path?: string, selected?: string): StartupStep {
  const prerequisite = startupPrerequisite();
  if (prerequisite) return prerequisite;
  if (!path || !existsSync(path)) return step('config', 'No target i247.yaml exists. init detects repository facts and asks before writing.', `i247 init${selected ? ` --project ${quote(selected)}` : ''}`);
  let config;
  try { config = loadConfig(path); }
  catch (error) { return step('config-check', `Configuration is invalid: ${String(error)}`, `i247 config check --config ${quote(path)}`); }
  const id = selected ?? config.id;
  if (id !== config.id) return step('project', `Select one configured project: ${config.id}`, `i247 start --config ${quote(path)} --project ${quote(config.id)}`);
  const project = config;
  const selector = `--config ${quote(path)} --project ${quote(id)}`;
  if (!project.githubReadiness) return step('readiness', 'No repository CI/publication contract is configured; reconcile githubReadiness in i247.yaml.', `i247 config reference`);
  try {
    const driver = taskFieldsDriver(project.tasks.driver);
    const catalog = driver.catalog(project.githubReadiness.repository);
    for (const [, option] of Object.entries(driver.priorityOptions(project.priorities))) driver.option(catalog, option);
  } catch (error) { return step('task-fields', `Native task fields are unavailable or Priority options need mapping: ${String(error)}. Only the native driver is currently supported; personal repositories need the labels driver from #587.`, `i247 config check ${selector}`); }
  return startupFactory(config, selector);
}

export function runStart({ values, output }: CliContext) {
  const result = inspectStartup(values.config ?? (existsSync(join(process.cwd(), 'i247.yaml')) ? join(process.cwd(), 'i247.yaml') : undefined), values.project);
  output(result, () => `checked: ${result.checked}\nstep: ${result.step}\nnext: ${result.next}\n${result.hostAction ? `host-action: ${JSON.stringify(result.hostAction)}\n` : ''}${result.prompt ? `prompt:\n${result.prompt}\n` : ''}`);
}

function startupPrerequisite(): StartupStep | undefined {
  if (!probe('node', ['--version'])?.match(/^v(?:22\.(?:1[3-9]|[2-9]\d)|2[3-9]\.|[3-9]\d\.)/)) return step('node', 'Node.js >=22.13 is required by the installed runtime.', 'node --version');
  if (probe('gh', ['auth', 'status']) === undefined) return step('github', 'GitHub CLI authentication is unavailable.', 'gh auth login');
  const t3 = cliCommand(['t3']);
  if (probe(t3[0], ['--version']) === undefined) return step('t3', 'T3 CLI is unavailable; install T3 Code and its CLI.', 't3 install');
  if (probe('i247', ['--version']) === undefined) return step('launcher', 'Installed i247 launcher was not found on PATH. Run this from the i247 source checkout.', 'make install');
  return undefined;
}
