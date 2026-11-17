import { coreStore } from '../config/state/core-store.js';
import { resolveBinding } from '../config/state/bindings.js';
import { z } from 'zod';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { FactoryConfig } from '../config/config.js';
import { cliCommand } from '../runtime/cli-command.js';
import { probe, quote } from './process.js';
import { step, type StartupStep } from './start.js';
import type { ScheduleState } from '../schedules/schedule-store.js';

type Project = FactoryConfig;

function mergedBootstrap(repo: string, root: string): boolean {
  const raw = probe('gh', ['repo', 'view', repo, '--json', 'defaultBranchRef'], root);
  if (!raw) return false;
  const branch = (JSON.parse(raw) as { defaultBranchRef: { name: string } }).defaultBranchRef.name;
  return ['i247.yaml', 'Makefile', '.github/ISSUE_TEMPLATE/task.md'].every(path => probe('gh', ['api', `repos/${repo}/contents/${path}?ref=${encodeURIComponent(branch)}`], root) !== undefined);
}

/** Continue through externally provisioned state, keeping unknown observations explicit. */
export function startupFactory(config: FactoryConfig, selector: string): StartupStep {

  const project = config;
  const repo = project.githubReadiness!.repository;
  if (!mergedBootstrap(repo, project.root)) return step('bootstrap', 'Root config, Makefile and task template have not all been observed on the default branch. Prepare the CI identity contract, product context, quality gate and labels per docs/onboarding.md in a bootstrap PR. A human OWNER must merge it once; start never merges.', `gh pr list --repo ${quote(repo)} --state open`);
  const admission = startupAdmission(config, selector);
  if (typeof admission !== 'string') return admission;
  return graphStartup(config, selector, admission);
}

function startupAdmission(config: FactoryConfig, selector: string): string | StartupStep {
  const state = coreStore(config).read();
  if (state?.lifecycle !== 'initialized') return step('state', 'Managed installation state is missing/uninitialized; local-only handovers, STOP and obligations remain unknown. Restore/import or explicitly initialize before continuing.', `i247 state status ${selector}`);
  if (state.recovery.hold || state.stop?.active) return step('owner-resume', 'Initialization/recovery or STOP remains on hold until an explicit OWNER instruction is recorded; no process/session restart is inferred.', `i247 state status ${selector}`);
  return state.installation.id;
}

/** Plan only: host receipts and binding writes belong to their existing boundaries. */
function graphStartup(config: FactoryConfig, selector: string, installation: string): StartupStep {
  const roles = config.topology.actors;
  const entrypoint = config.topology.entrypoint;
  const ordered = [entrypoint, ...Object.keys(roles).filter(id => id !== entrypoint && roles[id].placement === 'standalone')];
  const command = cliCommand(config.scheduling?.command ?? ['t3']);
  for (const role of ordered) {
    const binding = resolveBinding(config, role);
    if (binding.mismatch || binding.registered?.status === 'stale') return step('binding-correction',
      `Binding for ${role} is stale or disagrees with its explicit pin; preserve active work and reconcile the observed session before continuing.`, `i247 state status ${selector}`);
    if (!binding.threadId) return standaloneStep(config, role, selector, installation);
    const raw = probe(command[0], [...command.slice(1), 'thread', 'show', binding.threadId, '--json', '--messages', '1'], config.root);
    const observed = observeThread(raw, binding.threadId);
    if (!observed) return step('thread-observation', `Recorded standalone ${role} is unreadable or its host state is unknown; no replacement is requested.`, `${command.map(quote).join(' ')} thread show ${quote(binding.threadId)} --json`);
    if (observed.archived) return step('archived-session', `Recorded standalone ${role} is archived; preserve it until an explicit OWNER transition.`, `i247 state status ${selector}`);
  }
  if (!Object.keys(config.scheduling?.schedules ?? {}).length) return step('scheduling', 'Required standalone sessions are readable, including idle sessions. No sensor schedule exists; configure scheduling.schedules. Delegates are requested only for assigned work.', 'i247 config reference');
  return schedulerStep(config, selector);
}

function standaloneStep(config: FactoryConfig, role: string, selector: string, installation: string): StartupStep {
  const profile = config.profiles[config.roles[role].profile];
  return {
    ...step('standalone-launch', `No binding for standalone ${role}. Ask the host for t3_thread_launch with the exact configured profile; if unavailable, report that missing capability. Reuse the request ID after an uncertain reply; record the actual thread only after a host receipt.`, 'Host: t3_thread_launch, then observe its receipt and register the actual thread with state bind'),
    hostAction: { tool: 't3_thread_launch', role, profile: { ...profile }, clientRequestId: `startup:${installation}:${role}`, bindingKey: role, root: config.root },
    prompt: `Act as ${role}. Run i247 briefing ${selector} --role ${quote(role)} and follow its context. Use your actual T3 thread identity. Work only on explicit owner-approved scope. The configured cold-start entrypoint is ${config.topology.entrypoint}. Reconcile required standalone roles through i247 start ${selector}. Parent placement grants no authority; preserve configured permissions and independent review. Delegate specialists only for assigned work using their configured parents/profiles. Never start all workers at boot. Register an observed actual thread only after a host receipt with i247 state bind ${selector} --key ${quote(role)} --value <actual-thread-id> --text <host-receipt-source>. T3 owns execution; do not infer a launch from this plan.`,
  };
}

function observeThread(raw: string | undefined, thread: string) {
  if (!raw) return undefined;
  try {
    const result = z.object({ thread: z.object({ threadId: z.literal(thread), runCount: z.number().int().nonnegative(), archived: z.boolean() }) }).safeParse(JSON.parse(raw));
    return result.success ? result.data.thread : undefined;
  } catch { return undefined; }
}

function schedulerStep(project: Project, selector: string): StartupStep {
  if (Object.values(project.scheduling!.schedules).some(schedule => schedule.backend === 't3')) {
    return step('schedules', 'T3 schedules are declared, but no actual host task observation has been verified here. A declaration is not an installed timer. Use the configured model input/context and the existing host schedule_task tool in the verified recipient thread, then bind/read back its actual receipt; preserve STOP and disabled intent.', 'i247 config reference');
  }
  // schedule.lock alone cannot prove a live process; the scheduler has no owner receipt.
  let state: ScheduleState;
  try { state = JSON.parse(readFileSync(join(project.root, '.state/schedule.json'), 'utf8')) as ScheduleState; }
  catch { state = {}; }
  const receipts = Object.entries(project.scheduling!.schedules).filter(([, schedule]) => schedule.backend === 'i247' && schedule.enabled).flatMap(([id, schedule]) =>
    schedule.audience.map(audience => ({
      receipt: state[JSON.stringify(schedule.timing.kind === 'once' ? [id, audience, 'once', schedule.timing.at] : [id, audience, resolveBinding(project, audience).threadId])],
      intervalMs: schedule.timing.kind === 'interval' ? schedule.timing.intervalSeconds * 1000 : Infinity,
    })));
  if (receipts.some(({ receipt }) => receipt?.failed === true)) return step('schedules', 'A scheduler receipt records failed or uncertain delivery. Check the scheduler error and repair its destination/access, then run the foreground loop in a dedicated terminal/service. It retries when the schedule is due; an uncertain send may be delivered twice. Rerun start after a successful pass clears the failure.', `i247 schedule loop ${selector}`);
  const recent = receipts.every(({ receipt, intervalMs }) =>
    receipt && Number.isFinite(receipt.at) && receipt.at <= Date.now() && Date.now() - receipt.at < intervalMs);
  return step(recent ? 'done' : 'schedules', recent ? 'Required standalone sessions are readable and a recent scheduler pass is recorded. This observation does not prove an active agent turn or perpetual scheduler liveness.' : 'Required standalone sessions are readable; no recent successful scheduler pass is recorded. Run the foreground loop in a dedicated terminal/service.', recent ? 'done' : `i247 schedule loop ${selector}`);
}
