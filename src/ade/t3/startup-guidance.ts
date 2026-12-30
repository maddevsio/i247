import { managesTaskScopedRoles } from '../../config/execution-topology/management.js';
import { cliCommand } from '../../runtime/cli-command.js';
import type { Caller } from '../caller.js';
import { discoverT3Reader } from './read-transport.js';
import type { FactoryConfig } from '../../config/config.js';
import { probe, quote } from '../../onboarding/process.js';
import type { StartupStep } from '../../onboarding/start.js';
import { t3LaunchProjection, t3Profile } from './profile-settings.js';
import { readT3ProviderUsage } from './provider-usage.js';

export type T3StandaloneLaunch = {
  tool: 't3_thread_launch'; role: string; profile: FactoryConfig['profiles'][string];
  clientRequestId: string; bindingKey: string; root: string;
  environmentId: string;
} & ReturnType<typeof t3LaunchProjection>;

export const legacySchedulerGuidance = 'A declaration is not an installed timer. For T3 role ticks, follow the host steps in i247 schedule status and bind actual receipts. For sensor schedules, reconcile existing owners without creating a second loop or inferring perpetual liveness. This plan invokes no recovery and establishes no automatic T3 reconnect hook; ambiguous liveness requires status inspection.';

export async function standaloneStep(config: FactoryConfig, role: string, selector: string, installation: string): Promise<StartupStep> {
  const profile = config.profiles[config.roles[role].profile];
  const inventory = await readT3ProviderUsage(undefined, config.t3?.environmentId).catch(() => undefined);
  const resolved = t3Profile(config, role, profile, inventory);
  if (!inventory || !resolved.selection || resolved.problems.length) return {
    step: 'standalone-profile', checked: `T3 launch profile for ${role} needs verification. ${resolved.problems.map(problem => problem.next).join(' ')}`,
    next: `i247 startup ${selector} --ade t3`,
  };
  const projection = t3LaunchProjection(resolved.selection, 'standalone');
  const delegateGuidance = managesTaskScopedRoles(config, role)
    ? 'Launch task-scoped roles as T3 delegates only for assigned work using their configured parents/profiles. '
    : '';
  return {
    step: 'standalone-launch',
    checked: `No binding for standalone ${role}. Use the verified host action. Reuse the request ID after an uncertain reply and record the actual thread after a host receipt.`,
    next: 'Host: t3_thread_launch, then observe its receipt and register the actual thread with state bind',
    hostAction: { tool: 't3_thread_launch', role, profile: { ...profile }, environmentId: inventory.environmentId,
      ...projection, clientRequestId: `startup:${installation}:${role}`, bindingKey: role, root: config.root },
    prompt: `Act as ${role}. Run i247 briefing ${selector} --role ${quote(role)} --section startup before acting. Read every required section and follow the configured context. Use your actual T3 thread identity. Work only on explicit owner-approved scope. The configured cold-start entrypoint is ${config.topology.entrypoint}. Reconcile required standalone roles through i247 diagnostics ${selector}. Parent placement grants no authority; preserve configured permissions and independent review. ${delegateGuidance}Never start all workers at boot. Register an observed actual thread only after a host receipt with i247 state bind ${selector} --key ${quote(role)} --value <actual-thread-id> --text <host-receipt-source>. T3 owns execution; do not infer a launch from this plan.`,
  };
}

export async function observeLocalT3() {
  try {
    const { descriptor } = await discoverT3Reader();
    return { ready: true, environmentId: descriptor.environmentId, reason: `Local T3 runtime ${descriptor.environmentId} is reachable.` };
  } catch (error) {
    return { ready: false, reason: `${String(error)}. Open T3 Code and verify the local Orchestrator V2 runtime.` };
  }
}

export function t3StartupPrerequisite(caller: Caller, command: string): StartupStep | undefined {
  const required = command === 'startup' ? caller.backend === 't3' : caller.backend !== 'orca';
  if (required && probe(cliCommand(['t3'])[0], ['--version']) === undefined) {
    return { step: 't3', checked: 'T3 CLI is unavailable; install T3 Code and its CLI.', next: 't3 install' };
  }
}

export function t3TargetMismatch(expected: string, actual: string | undefined, selector: string): StartupStep {
  return { step: 'ade-target', checked: `The selected config expects T3 environment ${expected}; the local host reports ${actual}.`,
    next: `Verify the intended T3 environment and rerun i247 startup --ade t3 ${selector}.` };
}
