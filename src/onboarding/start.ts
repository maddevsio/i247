import { observeLocalOrca, resolveCaller, type Caller } from '../ade/caller.js';
import { discoverT3Reader } from '../ade/t3/read-transport.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { configCommandFlag, selectedConfigSource } from '../config/source.js';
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
import { startupOrca, type OrcaStartupReport } from './startup-orca.js';
import { nativeStartup, projectConfigADE } from './startup-native.js';
import type { FactoryConfig } from '../config/config.js';

type Backend = NonNullable<Caller['backend']>;
type PlanningHost = { backend: Backend; runtime: 'ready' | 'unknown'; caller: Caller;
  observation: string; config: string; installation?: string; environmentId?: string };
export interface StartupStep {
  step: string; checked: string; next: string; prompt?: string;
  orca?: { runtime: 'ready' | 'unknown'; caller: 'unverified' | 't3' | 'orca'; observation: string; config: string };
  planningHost?: PlanningHost;
  orcaPlan?: OrcaStartupReport;
  forcedADE?: Backend;
  selectedADE?: Backend;
  selectedConfig?: string | null;
  nativeSchedules?: ReturnType<typeof plannedSchedules>;
  retry?: string;
  mismatch?: { id: string; declaredBackend: Backend; selectedADE: Backend; audience: string[] };
  disabledSchedules?: { id: string; backend: Backend; audience: string[] }[];
  hostAction?: { tool: 't3_thread_launch'; role: string; profile: FactoryConfig['profiles'][string];
    clientRequestId: string; bindingKey: string; root: string };
}
export const step = (name: string, checked: string, next: string): StartupStep => ({ step: name, checked, next });

/** Stop at the first missing prerequisite; never perform the suggested action. */
export async function inspectStartup(path?: string, caller = resolveCaller(), command = 'diagnostics'): Promise<StartupStep> {
  if (caller.backend === null && caller.reason) return callerRetry(caller.reason, path, command, caller.orcaRuntimeReady);
  const prerequisite = startupPrerequisite(caller, command);
  if (prerequisite) return prerequisite;
  const target = startupConfig(path, command);
  return 'step' in target ? target : planStartup(target.config, target.selector, caller, command);
}

function callerRetry(reason: string, path: string | undefined, command: string, orcaRuntimeReady?: true) {
  if (command === 'diagnostics') return step('ade-caller', reason, 'Verify the invoking ADE session and retry i247 diagnostics.');
  if (orcaRuntimeReady) return step('ade-caller', `${reason} The local Orca runtime is ready for explicit read-only planning.`,
    `i247 startup --ade orca${configCommandFlag(path)}`);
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

function startupContract(config: FactoryConfig, selector: string) {
  if (!config.githubReadiness) return step('readiness', 'No repository CI/publication contract is configured; reconcile githubReadiness in i247.yaml.', `i247 config reference`);
  try {
    const driver = taskFieldsDriver(config);
    const catalog = driver.catalog(config.githubReadiness.repository);
    for (const [, option] of Object.entries(driver.priorityOptions(config.priorities))) driver.option(catalog, option);
  } catch (error) { return step('task-fields', `Task fields or priority mappings are unavailable for tasks.driver: ${config.tasks.driver}. Use labels with configured mappings for personal repositories, or native where GitHub supports native fields. ${String(error)}`, `i247 config check ${selector}`); }
}

async function planStartup(config: FactoryConfig, selector: string, caller: Caller, command: string) {
  if (command === 'startup' && caller.backend) {
    return planNative(config, selector, caller.backend, () => {
      const contract = startupContract(config, selector);
      return contract ?? (caller.backend === 'orca' ? inspectOrca(config, selector, caller) : startupFactory(config, selector));
    });
  }
  const contract = startupContract(config, selector);
  if (contract) return contract;
  if (caller.backend === 'orca') {
    return step('ade', 'Orca native chat and local runtime are verified. Inspect the current installation before requesting a launch.', `i247 state status ${selector}`);
  }
  if (command === 'startup' && caller.backend !== 't3') return inspectUnlaunchedStartup(config, selector);
  return startupFactory(config, selector);
}

function inspectUnlaunchedStartup(config: FactoryConfig, selector: string) {
  const admission = startupAdmission(config, selector);
  if (typeof admission !== 'string') return admission;
  return step('ade-caller', 'The intended ADE is unverified. Rerun from a live host chat to verify the caller. For explicit local planning, add --ade t3 or --ade orca to the command below.', `i247 startup ${selector}`);
}

async function planNative(config: FactoryConfig, selector: string, backend: Backend, plan: () => StartupStep | Promise<StartupStep>,
  original = config, forced = false) {
  const { disabled, refusal } = nativeStartup(config, backend, selector, forced);
  return { ...(refusal ?? await plan()), selectedADE: backend, selectedConfig: selectedConfigSource(config, 'invocation'),
    ...(disabled.length && { disabledSchedules: disabled }), ...(!refusal && { nativeSchedules: plannedSchedules(config, original, backend) }) };
}

function plannedSchedules(config: FactoryConfig, original: FactoryConfig, backend: Backend) {
  return Object.entries(config.scheduling?.schedules ?? {}).map(([id, schedule]) => ({
    id, owner: schedule.owner, audience: schedule.audience, enabled: schedule.enabled,
    declaredBackend: original.scheduling!.schedules[id].backend, effectiveBackend: schedule.backend === 'ade' ? backend : schedule.backend,
  }));
}

async function inspectOrca(config: FactoryConfig, selector: string, caller: Caller, plan?: string) {
  const admission = startupAdmission(config, selector);
  if (typeof admission !== 'string') return admission;
  const host = observeLocalOrca();
  return host.command ? startupOrca(config, selector, admission, host.command, caller, plan)
    : step('ade-runtime', host.reason!, `i247 startup --ade orca ${selector}`);
}

async function explicitStartup(path: string, backend: Backend, caller: Caller, options: { plan?: string; override: boolean; legacy: boolean }): Promise<StartupStep> {
  const host = backend === 'orca' ? observeExplicitOrca() : await observeLocalT3();
  const planningHost: PlanningHost = { backend, runtime: host.ready ? 'ready' : 'unknown',
    caller, config: path, observation: host.reason ?? 'Local Orca runtime is ready.',
    ...'environmentId' in host && { environmentId: host.environmentId } };
  const legacy = backend === 'orca' ? { orca: { runtime: planningHost.runtime, caller: caller.backend ?? 'unverified' as const,
    config: path, observation: planningHost.observation } } : {};
  return { ...await planExplicitTarget(path, planningHost, 'command' in host ? host.command : undefined, options),
    ...legacy, planningHost, ...(options.override && { forcedADE: backend,
      retry: `i247 startup${configCommandFlag(path)} --ade ${backend} --override-config-ade` }) };
}

function observeExplicitOrca() {
  const host = observeLocalOrca();
  return { ...host, ready: Boolean(host.command) };
}

async function observeLocalT3() {
  try {
    const { descriptor } = await discoverT3Reader();
    return { ready: true, environmentId: descriptor.environmentId, reason: `Local T3 runtime ${descriptor.environmentId} is reachable.` };
  } catch (error) {
    return { ready: false, reason: `${String(error)}. Open T3 Code and verify the local Orchestrator V2 runtime.` };
  }
}

async function planExplicitTarget(path: string, host: PlanningHost, orca: string | undefined,
  options: { plan?: string; override: boolean; legacy: boolean }) {
  const target = startupConfig(path, 'startup');
  if ('step' in target) return target;
  const admission = startupAdmission(target.config, target.selector);
  if (typeof admission !== 'string') return admission;
  host.installation = admission;
  if (host.runtime !== 'ready') return step('ade-runtime', host.observation, `i247 startup --ade ${host.backend} ${target.selector}`);
  if (options.legacy && host.caller.backend === 't3' && Object.values(target.config.scheduling?.schedules ?? {}).some(row => row.backend === 'ade')) {
    return step('ade-plan-conflict', 'The verified T3 caller cannot use an Orca plan for automatic portable startup.',
      `Run i247 startup ${target.selector} from the selected ADE without --orca-plan.`);
  }
  const original = target.config;
  if (options.override) {
    try { target.config = projectConfigADE(target.config, host.backend); }
    catch (error) { return step('ade-override-conflict', String(error), `Inspect the selected config with i247 config check ${target.selector}.`); }
  }
  return planNative(target.config, target.selector, host.backend, () => planReadyHost(target, host, admission, orca, options), original, options.override);
}

function planReadyHost(
  target: { config: FactoryConfig; selector: string }, host: PlanningHost, admission: string, orca: string | undefined,
  options: { plan?: string; override: boolean },
) {
  if (orca) return startupOrca(target.config, target.selector, admission, orca, host.caller, options.plan, options.override, true);
  const expected = target.config.t3?.environmentId;
  if (expected && expected !== host.environmentId) {
    return step('ade-target', `The selected config expects T3 environment ${expected}; the local host reports ${host.environmentId}.`,
      `Verify the intended T3 environment and rerun i247 startup --ade t3 ${target.selector}.`);
  }
  return startupContract(target.config, target.selector) ?? startupFactory(target.config, target.selector);
}

export async function runStart({ command, values, output }: CliContext) {
  const path = values.config ?? discoverConfig();
  if (values.id) return targetedScheduleReport(path, values.id, output);
  const plan = values['orca-plan'] as string | undefined;
  if (values.ade === 't3' && plan) throw new VerbRefusal('--orca-plan requires Orca planning; remove it when using --ade t3');
  const requested = values.ade as Backend | undefined;
  const override = values['override-config-ade'] === true;
  if (override && !requested) throw new VerbRefusal('--override-config-ade requires explicit --ade t3 or --ade orca.');
  const backend = requested ?? (plan ? 'orca' : undefined);
  const caller = resolveCaller();
  const result = backend ? await explicitStartup(resolve(path ?? 'i247.yaml'), backend, caller, { plan, override, legacy: !requested })
    : await inspectStartup(path, caller, command);
  if (path && ['schedules', 'done'].includes(result.step)) return startupScheduleReport(path, result, output);
  renderStartup(result, output);
}

export function renderPlanningHost(result: StartupStep) {
  const host = result.planningHost;
  if (!host) return result.selectedADE ? `config: ${result.selectedConfig}\nade: ${result.selectedADE}\n` : '';
  return `config: ${host.config}\nade: ${host.backend}${result.forcedADE ? ' (configuration override)' : ''}\nruntime: ${host.runtime} — ${host.observation}\ncaller: ${host.caller.backend ?? 'unverified'}\ncaller evidence: ${JSON.stringify(host.caller)}\ninstallation: ${host.installation ?? 'unverified'}\n`;
}

export function renderStartup(result: StartupStep, output: CliContext['output']) {
  const host = renderPlanningHost(result) + renderScheduleRoutes(result);
  output(result, () => `${host}checked: ${result.checked}\nstep: ${result.step}\nnext: ${result.next}\n${renderStartupRetry(result)}${result.orcaPlan ? renderOrcaReport(result.orcaPlan) : ''}${result.hostAction ? `host-action: ${JSON.stringify(result.hostAction)}\n` : ''}${result.prompt ? `prompt:\n${result.prompt}\n` : ''}`);
}

export function renderStartupRetry(result: StartupStep) {
  return result.retry ? `recheck: ${result.retry}\n` : '';
}

export function renderScheduleRoutes(result: StartupStep) {
  const disabled = (result.disabledSchedules ?? []).map(row => `${row.id}: disabled · ${row.backend} · audience ${row.audience.join(', ')}\n`);
  const routes = (result.nativeSchedules ?? []).filter(row => row.declaredBackend !== row.effectiveBackend)
    .map(row => `${row.id}: ${row.declaredBackend} → ${row.effectiveBackend} · audience ${row.audience.join(', ')}\n`);
  return [...disabled, ...routes].join('');
}

function renderOrcaReport(report: OrcaStartupReport) {
  const delegates = report.delegates.map(row =>
    `${row.role}: delegate under ${row.parent}; profile ${JSON.stringify(row.profile)}. ${row.next}
`).join('');
  const roles = report.roles.map(row => [
    `${row.role}: standalone ${row.backend}; action: ${row.action}; profile ${JSON.stringify(row.profile)}; schedule owner ${row.scheduleOwner}`,
    `chat: ${row.session?.sessionId ?? 'unobserved'}; workspace: ${row.workspaceId ?? 'unobserved'}; binding: ${row.binding}; briefing: ${row.briefing}; counterparts: ${row.counterparts}`,
    row.recordedSession && `recorded session: ${row.recordedSession.backend} ${row.recordedSession.sessionId}`,
    row.automationId && `automation: ${row.automationId}; tick delivery: ${JSON.stringify(row.runs)}`,
    row.next, row.prompt && `prompt:\n${row.prompt}`, row.recurring && `recurring prompt:\n${row.recurring}`,
  ].filter(Boolean).join('\n')).join('\n');
  const example = report.example ? `plan example: ${JSON.stringify(report.example)}\nperiodic role template: ${JSON.stringify(report.periodicTemplate)}\n` : '';
  return `installation: ${report.installation}\nlauncher: ${report.launcher}\ncaller observation: ${JSON.stringify(report.caller)}\nentrypoint: ${report.entrypoint}\ndeclared schedule owners: ${JSON.stringify(report.schedules)}\n${roles}\n${delegates}${report.settings}\n${example}recheck: ${report.retry}\n`;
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
