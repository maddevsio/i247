import { orcaChatRecovery } from '../ade/orca/startup-guidance.js';
import { standaloneStep, legacySchedulerGuidance } from '../ade/t3/startup-guidance.js';
import { coreStore } from '../config/state/core-store.js';
import { resolveBinding } from '../config/state/bindings.js';
import type { Session } from '../model/session.js';
import type { FactoryConfig } from '../config/config.js';
import { verifyOrcaStandaloneBinding } from '../ade/orca/standalone-binding.js';
import { verifyOrcaChat } from '../ade/orca/placement.js';
import { observeT3ThreadLifecycle } from '../ade/t3/thread-projection.js';
import { startupOwnerProfiles } from './startup-owner-profiles.js';
import { probe, quote } from './process.js';
import { bootstrapFileMetadata } from './bootstrap-transport.js';
import { step, type StartupStep } from './start.js';
import { scheduleStatus } from '../schedules/schedule-observations.js';
import type { Caller } from '../ade/caller.js';
import { missingStateGuidance, stateCommand } from '../state/missing-guidance.js';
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
export async function startupFactory(config: FactoryConfig, selector: string, caller?: Caller, backend?: Caller['backend']): Promise<StartupStep> {

  const project = config;
  const repo = project.githubReadiness!.repository;
  const bootstrap = mergedBootstrap(repo, project.root);
  if (bootstrap === 'unknown') return step('bootstrap-observation', 'GitHub could not confirm the bootstrap files on the default branch. Check authentication and connectivity, then retry diagnostics.', 'gh auth status');
  if (bootstrap === 'missing') return step('bootstrap', 'Root config, Makefile and task template have not all been observed on the default branch. Use i247 setup to prepare the CI identity contract, product context, quality gate and labels in a bootstrap PR. A human OWNER must merge it once; diagnostics never merges.', `gh pr list --repo ${quote(repo)} --state open`);
  const admission = startupAdmission(config, caller, backend);
  if (typeof admission !== 'string') return admission;
  return graphStartup(config, selector, admission);
}

export function startupAdmission(config: FactoryConfig, caller?: Caller, backend?: Caller['backend']): string | StartupStep {
  let state;
  try { state = coreStore(config).read(); }
  catch { return missingStateStep(config, caller, backend); }
  if (state?.lifecycle !== 'initialized') return missingStateStep(config, caller, backend);
  if (state.recovery.hold || state.stop?.active || state.maintenance || state.relocation || state.restoration) return step('owner-resume', 'Initialization/recovery or STOP remains on hold until an explicit OWNER instruction is recorded; no process/session restart is inferred.', stateCommand(config, 'status'));
  return startupOwnerProfiles(config, state) ?? state.installation.id;
}

function missingStateStep(config: FactoryConfig, caller?: Caller, backend?: Caller['backend']) {
  const state = missingStateGuidance(config, caller, backend);
  return { ...step('state', 'Managed installation state is missing, uninitialized or unavailable. Local-only handovers, STOP and obligations remain unknown.', state.next), state };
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
      try { verifyRecordedOrcaChat(config, role, binding.session); }
      catch { return orcaChatRecovery(role, selector); }
      continue;
    }
    if (!binding.threadId) return standaloneStep(config, role, selector, installation);
    const observed = await observeT3ThreadLifecycle(binding.threadId).catch(() => undefined);
    if (!observed || observed.deletedAt) return step('thread-observation', `Recorded standalone ${role} is unreadable or its host state is unknown; no replacement is requested.`, `i247 observe-orchestration --thread ${quote(binding.threadId)} --format json`);
    if (observed.archivedAt) return step('archived-session', `Recorded standalone ${role} is archived; preserve it until an explicit OWNER transition.`, `i247 state status ${selector}`);
  }
  if (!Object.keys(config.scheduling?.schedules ?? {}).length) return step('scheduling', 'Required standalone sessions are readable, including idle sessions. No sensor schedule exists; configure scheduling.schedules. Task-scoped roles are requested only for assigned work.', 'i247 config reference');
  return schedulerStep(config, selector);
}

function verifyRecordedOrcaChat(config: FactoryConfig, role: string, session: Extract<Session, { backend: 'orca' }>) {
  if (config.profiles[config.roles[role].profile].provider === 'claude') {
    verifyOrcaStandaloneBinding(config, role, session);
  } else verifyOrcaChat(session);
}

function schedulerStep(project: Project, selector: string): StartupStep {
  const status = scheduleStatus(project);
  return step(status.healthy ? 'done' : 'schedules',
    `${renderScheduleHealth(status)}. ${legacySchedulerGuidance}`,
    status.healthy ? 'done' : `i247 schedule ${status.loop.state === 'missing' ? 'loop' : 'status'} ${selector}`);
}
