import type { FactoryConfig } from '../../config/config.js';
import { quote } from '../../onboarding/process.js';
import type { StartupStep } from '../../onboarding/start.js';

export const legacySchedulerGuidance = 'A declaration is not an installed timer. For T3 role ticks, follow the host steps in i247 schedule status and bind actual receipts. For sensor schedules, reconcile existing owners without creating a second loop or inferring perpetual liveness. This plan invokes no recovery and establishes no automatic T3 reconnect hook; ambiguous liveness requires status inspection.';

export function standaloneStep(config: FactoryConfig, role: string, selector: string, installation: string): StartupStep {
  const profile = config.profiles[config.roles[role].profile];
  return {
    step: 'standalone-launch',
    checked: `No binding for standalone ${role}. Ask the host for t3_thread_launch with the exact configured profile; if unavailable, report that missing capability. Reuse the request ID after an uncertain reply; record the actual thread only after a host receipt.`,
    next: 'Host: t3_thread_launch, then observe its receipt and register the actual thread with state bind',
    hostAction: { tool: 't3_thread_launch', role, profile: { ...profile }, clientRequestId: `startup:${installation}:${role}`, bindingKey: role, root: config.root },
    prompt: `Act as ${role}. Run i247 briefing ${selector} --role ${quote(role)} --section startup before acting. Read every required section and follow the configured context. Use your actual T3 thread identity. Work only on explicit owner-approved scope. The configured cold-start entrypoint is ${config.topology.entrypoint}. Reconcile required standalone roles through i247 diagnostics ${selector}. Parent placement grants no authority; preserve configured permissions and independent review. Launch task-scoped roles as T3 delegates only for assigned work using their configured parents/profiles. Never start all workers at boot. Register an observed actual thread only after a host receipt with i247 state bind ${selector} --key ${quote(role)} --value <actual-thread-id> --text <host-receipt-source>. T3 owns execution; do not infer a launch from this plan.`,
  };
}
