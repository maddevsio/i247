import { observeLocalOrca, resolveCaller, type Caller } from '../ade/caller.js';
import { configCommandFlag } from '../config/source.js';
import { resolve } from 'node:path';
import { existsSync } from 'node:fs';
import { discoverConfig } from '../config/discovery.js';
import { inspectConfig } from './config-inspection.js';
import type { CliContext } from '../cli/input.js';
import { cliCommand } from '../runtime/cli-command.js';
import { taskFieldsDriver } from '../task-fields/driver.js';
import { launcherSha } from '../runtime/launcher-version.js';
import { probe } from './process.js';
import { startupAdmission, startupFactory } from './startup-factory.js';
import { startupScheduleReport, targetedScheduleReport } from './startup-schedules.js';
import type { FactoryConfig } from '../config/config.js';

export interface StartupStep {
  step: string; checked: string; next: string; prompt?: string;
  orca?: { runtime: 'ready' | 'unknown'; caller: 'unverified'; observation: string; config: string };
  hostAction?: { tool: 't3_thread_launch'; role: string; profile: FactoryConfig['profiles'][string];
    clientRequestId: string; bindingKey: string; root: string };
}
export const step = (name: string, checked: string, next: string): StartupStep => ({ step: name, checked, next });

/** Stop at the first missing prerequisite; never perform the suggested action. */
export async function inspectStartup(path?: string, caller = resolveCaller(), command = 'diagnostics'): Promise<StartupStep> {
  if (caller.backend === null && caller.reason) return callerRetry(caller.reason, path, command);
  const prerequisite = startupPrerequisite(caller, command);
  if (prerequisite) return prerequisite;
  const target = startupConfig(path, command);
  return 'step' in target ? target : planStartup(target.config, target.selector, caller, command);
}

function callerRetry(reason: string, path: string | undefined, command: string) {
  if (command === 'diagnostics') return step('ade-caller', reason, 'Verify the invoking ADE session and retry i247 diagnostics.');
  return step('ade-caller', `${reason} Verify the intended ADE from a live chat, then rerun the command below.`, `i247 startup${configCommandFlag(path)}`);
}

function startupConfig(path: string | undefined, command: string) {
  if (!path || !existsSync(path)) return command === 'startup'
    ? step('config', 'The selected configuration is missing.', `i247 setup${configCommandFlag(path)}`)
    : step('config', 'No target i247.yaml exists. init detects repository facts and asks before writing.', 'i247 init');
  const inspection = inspectConfig(path);
  if (!inspection.config) return step('config-check', inspection.problem!,
    command === 'startup' ? `i247 setup${configCommandFlag(path)}` : inspection.next!);
  return { config: inspection.config, selector: configCommandFlag(path).trimStart() };
}

function planStartup(config: FactoryConfig, selector: string, caller: Caller, command: string) {
  if (!config.githubReadiness) return step('readiness', 'No repository CI/publication contract is configured; reconcile githubReadiness in i247.yaml.', `i247 config reference`);
  try {
    const driver = taskFieldsDriver(config);
    const catalog = driver.catalog(config.githubReadiness.repository);
    for (const [, option] of Object.entries(driver.priorityOptions(config.priorities))) driver.option(catalog, option);
  } catch (error) { return step('task-fields', `Task fields or priority mappings are unavailable for tasks.driver: ${config.tasks.driver}. Use labels with configured mappings for personal repositories, or native where GitHub supports native fields. ${String(error)}`, `i247 config check ${selector}`); }
  if (command === 'startup' && caller.backend !== 't3') return inspectUnlaunchedStartup(config, selector, caller);
  if (caller.backend === 'orca') return orcaStartup(selector);
  return startupFactory(config, selector);
}

function inspectUnlaunchedStartup(config: FactoryConfig, selector: string, caller: Caller) {
  const admission = startupAdmission(config, selector);
  if (typeof admission !== 'string') return admission;
  if (caller.backend === 'orca') return orcaStartup(selector);
  return step('ade-caller', 'The intended ADE is unverified. From a live chat in the intended ADE, rerun the command below to verify the caller before planning a role launch.', `i247 startup ${selector}`);
}

function orcaStartup(selector: string, caller = 'Orca native chat and local runtime are verified.') {
  return step('ade', `${caller} Existing registered sessions retain their T3 backend. Orca role launch guidance is unavailable in this version. Inspect the current installation before requesting a launch.`, `i247 state status ${selector}`);
}

function explicitOrcaStartup(path: string): StartupStep {
  const host = observeLocalOrca();
  const orca: NonNullable<StartupStep['orca']> = {
    runtime: host.command ? 'ready' : 'unknown', caller: 'unverified', config: path,
    observation: host.reason ?? 'Local Orca runtime is ready.',
  };
  const target = startupConfig(path, 'startup');
  if ('step' in target) return { ...target, orca };
  const admission = startupAdmission(target.config, target.selector);
  if (typeof admission !== 'string') return { ...admission, orca };
  const result = host.command ? orcaStartup(target.selector, 'Explicit Orca planning intent selected.')
    : step('ade-runtime', 'Local Orca readiness is unknown.', `i247 startup --ade orca ${target.selector}`);
  return { ...result, orca };
}

export async function runStart({ command, values, output }: CliContext) {
  const path = values.config ?? discoverConfig();
  if (values.id) return targetedScheduleReport(path, values.id, output);
  if (values.ade === 'orca') return renderStartup(explicitOrcaStartup(resolve(path ?? 'i247.yaml')), output);
  const result = await inspectStartup(path, resolveCaller(), command);
  if (path && ['schedules', 'done'].includes(result.step)) return startupScheduleReport(path, result, output);
  renderStartup(result, output);
}

export function renderStartup(result: StartupStep, output: CliContext['output']) {
  const orca = result.orca;
  const host = orca ? `config: ${orca.config}\nade: orca\nruntime: ${orca.runtime} — ${orca.observation}\ncaller: ${orca.caller}\n` : '';
  output(result, () => `${host}checked: ${result.checked}\nstep: ${result.step}\nnext: ${result.next}\n${result.hostAction ? `host-action: ${JSON.stringify(result.hostAction)}\n` : ''}${result.prompt ? `prompt:\n${result.prompt}\n` : ''}`);
}

function startupPrerequisite(caller: Caller, command: string): StartupStep | undefined {
  if (!probe('node', ['--version'])?.match(/^v(?:22\.(?:1[3-9]|[2-9]\d)|2[3-9]\.|[3-9]\d\.)/)) return step('node', 'Node.js >=22.13 is required by the installed runtime.', 'node --version');
  if (probe('gh', ['auth', 'status']) === undefined) return step('github', 'GitHub CLI authentication is unavailable.', 'gh auth login');
  if (needsT3(caller, command) && probe(cliCommand(['t3'])[0], ['--version']) === undefined) {
    return step('t3', 'T3 CLI is unavailable; install T3 Code and its CLI.', 't3 install');
  }
  if (command === 'startup') return undefined;
  if (launcherSha(args => probe('i247', args)) === undefined) return step('launcher', 'Installed i247 launcher was not found on PATH. Run this from the i247 source checkout.', 'make install');
  return undefined;
}

function needsT3(caller: Caller, command: string) {
  return command === 'startup' ? caller.backend === 't3' : caller.backend !== 'orca';
}
