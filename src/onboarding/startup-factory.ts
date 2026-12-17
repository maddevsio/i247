import { coreStore } from '../config/state/core-store.js';
import { resolveBinding } from '../config/state/bindings.js';
import type { FactoryConfig } from '../config/config.js';
import { verifyOrcaChat } from '../ade/orca/placement.js';
import { observeT3ThreadLifecycle } from '../ade/t3/thread-projection.js';
import { probe, quote } from './process.js';
import { bootstrapFileMetadata } from './bootstrap-transport.js';
import { step, type StartupStep } from './start.js';
import { scheduleStatus } from '../schedules/schedule-observations.js';
import { renderScheduleHealth } from '../schedules/schedule-health.js';

type Project = FactoryConfig;

function mergedBootstrap(repo: string, root: string): 'present' | 'missing' | 'unknown' {
  const raw = probe('gh', ['repo', 'view', repo, '--json', 'defaultBranchRef'], root);
  if (!raw) return 'unknown';
  const branch = (JSON.parse(raw) as { defaultBranchRef: { name: string } }).defaultBranchRef.name;
  for (const path of ['i247.yaml', 'Makefile', '.github/ISSUE_TEMPLATE/task.md']) {
    const endpoint = `repos/${repo}/contents/${path}?ref=${encodeURIComponent(branch)}`;
    const result = bootstrapFileMetadata(endpoint, root);
    if (result.status === 0) continue;
    // The included HTTP status separates missing paths from failed observations.
    return !result.error && /^HTTP\/\S+ 404(?:\s|$)/.test(result.stdout) ? 'missing' : 'unknown';
  }
  return 'present';
}

/** Continue through externally provisioned state, keeping unknown observations explicit. */
export async function startupFactory(config: FactoryConfig, selector: string): Promise<StartupStep> {

  const project = config;
  const repo = project.githubReadiness!.repository;
  const bootstrap = mergedBootstrap(repo, project.root);
  if (bootstrap === 'unknown') return step('bootstrap-observation', 'GitHub could not confirm the bootstrap files on the default branch. Check authentication and connectivity, then retry diagnostics.', 'gh auth status');
  if (bootstrap === 'missing') return step('bootstrap', 'Root config, Makefile and task template have not all been observed on the default branch. Use i247 setup to prepare the CI identity contract, product context, quality gate and labels in a bootstrap PR. A human OWNER must merge it once; diagnostics never merges.', `gh pr list --repo ${quote(repo)} --state open`);
  const admission = startupAdmission(config, selector);
  if (typeof admission !== 'string') return admission;
  return graphStartup(config, selector, admission);
}

export function startupAdmission(config: FactoryConfig, selector: string): string | StartupStep {
  const state = coreStore(config).read();
  if (state?.lifecycle !== 'initialized') return step('state', 'Managed installation state is missing/uninitialized; local-only handovers, STOP and obligations remain unknown. Restore/import or explicitly initialize before continuing.', `i247 state status ${selector}`);
  if (state.recovery.hold || state.stop?.active || state.maintenance || state.relocation || state.restoration) return step('owner-resume', 'Initialization/recovery or STOP remains on hold until an explicit OWNER instruction is recorded; no process/session restart is inferred.', `i247 state status ${selector}`);
  return state.installation.id;
}

/** Plan only: host receipts and binding writes belong to their existing boundaries. */
async function graphStartup(config: FactoryConfig, selector: string, installation: string): Promise<StartupStep> {
  const roles = config.topology.actors;
  const entrypoint = config.topology.entrypoint;
  const ordered = [entrypoint, ...Object.keys(roles).filter(id => id !== entrypoint && roles[id].placement === 'standalone')];
  for (const role of ordered) {
    const binding = resolveBinding(config, role);
    if (binding.mismatch || binding.registered?.status === 'stale') return step('binding-correction',
      `Binding for ${role} is stale or disagrees with its explicit pin; preserve active work and reconcile the observed session before continuing.`, `i247 state status ${selector}`);
    if (binding.session?.backend === 'orca') {
      try { verifyOrcaChat(binding.session); }
      catch { return step('chat-observation', `Recorded Orca chat for ${role} is unverified; preserve the binding and inspect the actual chat.`, `i247 startup --ade orca ${selector}`); }
      continue;
    }
    if (!binding.threadId) return standaloneStep(config, role, selector, installation);
    const observed = await observeT3ThreadLifecycle(binding.threadId).catch(() => undefined);
    if (!observed || observed.deletedAt) return step('thread-observation', `Recorded standalone ${role} is unreadable or its host state is unknown; no replacement is requested.`, `i247 observe-orchestration --thread ${quote(binding.threadId)} --format json`);
    if (observed.archivedAt) return step('archived-session', `Recorded standalone ${role} is archived; preserve it until an explicit OWNER transition.`, `i247 state status ${selector}`);
  }
  if (!Object.keys(config.scheduling?.schedules ?? {}).length) return step('scheduling', 'Required standalone sessions are readable, including idle sessions. No sensor schedule exists; configure scheduling.schedules. Delegates are requested only for assigned work.', 'i247 config reference');
  return schedulerStep(config, selector);
}

function standaloneStep(config: FactoryConfig, role: string, selector: string, installation: string): StartupStep {
  const profile = config.profiles[config.roles[role].profile];
  return {
    ...step('standalone-launch', `No binding for standalone ${role}. Ask the host for t3_thread_launch with the exact configured profile; if unavailable, report that missing capability. Reuse the request ID after an uncertain reply; record the actual thread only after a host receipt.`, 'Host: t3_thread_launch, then observe its receipt and register the actual thread with state bind'),
    hostAction: { tool: 't3_thread_launch', role, profile: { ...profile }, clientRequestId: `startup:${installation}:${role}`, bindingKey: role, root: config.root },
    prompt: `Act as ${role}. Run i247 briefing ${selector} --role ${quote(role)} --section startup before acting. Read every required section and follow the configured context. Use your actual T3 thread identity. Work only on explicit owner-approved scope. The configured cold-start entrypoint is ${config.topology.entrypoint}. Reconcile required standalone roles through i247 diagnostics ${selector}. Parent placement grants no authority; preserve configured permissions and independent review. Delegate specialists only for assigned work using their configured parents/profiles. Never start all workers at boot. Register an observed actual thread only after a host receipt with i247 state bind ${selector} --key ${quote(role)} --value <actual-thread-id> --text <host-receipt-source>. T3 owns execution; do not infer a launch from this plan.`,
  };
}

function schedulerStep(project: Project, selector: string): StartupStep {
  const status = scheduleStatus(project);
  return step(status.healthy ? 'done' : 'schedules',
    `${renderScheduleHealth(status)}. A declaration is not an installed timer. For T3 role ticks, follow the host steps in i247 schedule status and bind actual receipts. For sensor schedules, reconcile existing owners without creating a second loop or inferring perpetual liveness. This plan invokes no recovery and establishes no automatic T3 reconnect hook; ambiguous liveness requires status inspection.`,
    status.healthy ? 'done' : `i247 schedule ${status.loop.state === 'missing' ? 'loop' : 'status'} ${selector}`);
}
