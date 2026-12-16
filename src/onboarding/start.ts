import { resolveCaller, type Caller } from '../ade/caller.js';
import { configCommandFlag } from '../config/source.js';
import { existsSync } from 'node:fs';
import { discoverConfig } from '../config/discovery.js';
import { inspectConfig } from './config-inspection.js';
import type { CliContext } from '../cli/input.js';
import { cliCommand } from '../runtime/cli-command.js';
import { taskFieldsDriver } from '../task-fields/driver.js';
import { launcherSha } from '../runtime/launcher-version.js';
import { probe } from './process.js';
import { startupFactory } from './startup-factory.js';
import { startupScheduleReport, targetedScheduleReport } from './startup-schedules.js';
import type { FactoryConfig } from '../config/config.js';

export interface StartupStep {
  step: string; checked: string; next: string; prompt?: string;
  hostAction?: { tool: 't3_thread_launch'; role: string; profile: FactoryConfig['profiles'][string];
    clientRequestId: string; bindingKey: string; root: string };
}
export const step = (name: string, checked: string, next: string): StartupStep => ({ step: name, checked, next });

/** Stop at the first missing prerequisite; never perform the suggested action. */
export async function inspectStartup(path?: string, caller = resolveCaller()): Promise<StartupStep> {
  if (caller.backend === null && caller.reason) return step('ade-caller', caller.reason, 'Verify the invoking ADE session and retry diagnostics.');
  const prerequisite = startupPrerequisite(caller);
  if (prerequisite) return prerequisite;
  if (!path || !existsSync(path)) return step('config', 'No target i247.yaml exists. init detects repository facts and asks before writing.', 'i247 init');
  const inspection = inspectConfig(path);
  if (!inspection.config) return step('config-check', inspection.problem!, inspection.next!);
  const config = inspection.config;
  const project = config;
  if (!project.githubReadiness) return step('readiness', 'No repository CI/publication contract is configured; reconcile githubReadiness in i247.yaml.', `i247 config reference`);
  const selector = configCommandFlag(path).trimStart();
  try {
    const driver = taskFieldsDriver(project);
    const catalog = driver.catalog(project.githubReadiness.repository);
    for (const [, option] of Object.entries(driver.priorityOptions(project.priorities))) driver.option(catalog, option);
  } catch (error) { return step('task-fields', `Task fields or priority mappings are unavailable for tasks.driver: ${project.tasks.driver}. Use labels with configured mappings for personal repositories, or native where GitHub supports native fields. ${String(error)}`, `i247 config check ${selector}`); }
  if (caller.backend === 'orca') return step('ade', 'Orca native chat and local runtime are verified. Existing registered sessions retain their T3 backend. Confirm the configured role placement and available host capability before requesting any launch.', `i247 state status ${selector}`);
  return startupFactory(config, selector);
}

export async function runStart({ values, output }: CliContext) {
  const path = values.config ?? discoverConfig();
  if (values.id) return targetedScheduleReport(path, values.id, output);
  const result = await inspectStartup(path);
  if (path && ['schedules', 'done'].includes(result.step)) return startupScheduleReport(path, result, output);
  renderStartup(result, output);
}

export function renderStartup(result: StartupStep, output: CliContext['output']) {
  output(result, () => `checked: ${result.checked}\nstep: ${result.step}\nnext: ${result.next}\n${result.hostAction ? `host-action: ${JSON.stringify(result.hostAction)}\n` : ''}${result.prompt ? `prompt:\n${result.prompt}\n` : ''}`);
}

function startupPrerequisite(caller: Caller): StartupStep | undefined {
  if (!probe('node', ['--version'])?.match(/^v(?:22\.(?:1[3-9]|[2-9]\d)|2[3-9]\.|[3-9]\d\.)/)) return step('node', 'Node.js >=22.13 is required by the installed runtime.', 'node --version');
  if (probe('gh', ['auth', 'status']) === undefined) return step('github', 'GitHub CLI authentication is unavailable.', 'gh auth login');
  const t3 = cliCommand(['t3']);
  if (caller.backend !== 'orca' && probe(t3[0], ['--version']) === undefined) return step('t3', 'T3 CLI is unavailable; install T3 Code and its CLI.', 't3 install');
  if (launcherSha(args => probe('i247', args)) === undefined) return step('launcher', 'Installed i247 launcher was not found on PATH. Run this from the i247 source checkout.', 'make install');
  return undefined;
}
