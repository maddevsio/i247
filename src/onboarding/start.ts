import { t3Environment, t3Project } from '../config/t3-selectors.js';
import { managementIntervals } from '../runtime/management-intervals.js';
import { configCommandFlag } from '../config/config-source.js';
import { existsSync } from 'node:fs';
import { discoverConfig } from '../config/config-discovery.js';
import { inspectConfig } from './config-inspection.js';
import type { CliContext } from '../cli/cli-input.js';
import { cliCommand } from '../runtime/cli-command.js';
import { taskFieldsDriver } from '../task-fields/task-fields-driver.js';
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
export async function inspectStartup(path?: string): Promise<StartupStep> {
  const prerequisite = startupPrerequisite();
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
  if (config.t3?.management) {
    try { t3Environment(config); t3Project(config); managementIntervals(config); }
    catch (error) { return step('workflow-config', String(error), `i247 diagnostics ${selector}`); }
    return config.scheduling || config.workflow
      ? step('workflow-config', 'T3 workflow startup requires a clean installation configuration.', `i247 config reference`)
      : workflowStartup(selector);
  }
  return startupFactory(config, selector);
}

function workflowStartup(selector: string) {
  const [command, ...prefix] = cliCommand(['t3']);
  let disabled = false;
  const observed = probe(command, [...prefix, 'workflow', 'list', '--status', 'running', '--json'], undefined, message => {
    disabled = message.includes('Workflows are off');
  });
  const retry = `i247 diagnostics ${selector}`;
  if (disabled) {
    return step('workflow-disabled', 'Workflows are off on the selected T3 server. Enable Workflows in its Labs settings.', retry);
  }
  if (!workflowRunList(observed)) {
    return step('workflow-unavailable', 'The selected T3 server did not return a workflow run list. Check the server and run t3 workflow list --json.', retry);
  }
  return step('workflow-ready', 'Startup diagnostics passed. The owner can now start the T3 management workflow.', `i247 start ${selector}`);
}

function workflowRunList(observed: string | undefined) {
  if (observed === undefined) return false;
  try { return Array.isArray(JSON.parse(observed)); }
  catch { return false; }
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

function startupPrerequisite(): StartupStep | undefined {
  if (!probe('node', ['--version'])?.match(/^v(?:22\.(?:1[3-9]|[2-9]\d)|2[3-9]\.|[3-9]\d\.)/)) return step('node', 'Node.js >=22.13 is required by the installed runtime.', 'node --version');
  if (probe('gh', ['auth', 'status']) === undefined) return step('github', 'GitHub CLI authentication is unavailable.', 'gh auth login');
  const t3 = cliCommand(['t3']);
  if (probe(t3[0], ['--version']) === undefined) return step('t3', 'T3 CLI is unavailable; install T3 Code and its CLI.', 't3 install');
  if (probe('i247', ['--version']) === undefined) return step('launcher', 'Installed i247 launcher was not found on PATH. Run this from the i247 source checkout.', 'make install');
  return undefined;
}
