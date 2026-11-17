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
  const role = config.topology.coordinator;
  const state = coreStore(config).read();
  if (state?.lifecycle !== 'initialized') return step('state', 'Managed installation state is missing/uninitialized; local-only handovers, STOP and obligations remain unknown. Restore/import or explicitly initialize before continuing.', `i247 state status ${selector}`);
  if (state.recovery.hold) return step('owner-resume', 'Initialization/recovery remains on hold until an explicit OWNER instruction is recorded; no process/session restart is inferred.', `i247 state status ${selector}`);
  const thread = resolveBinding(project, role).threadId;
  const command = cliCommand(project.scheduling?.command ?? ['t3']);
  if (!thread) return coordinatorStep(role, selector, command, project.root);
  const observed = probe(command[0], [...command.slice(1), 'thread', 'show', thread, '--json', '--messages', '1'], project.root);
  if (!observed || !startedThread(observed, thread)) return step('coordinator-launch', 'Configured coordinator thread could not be read; verify its actual T3 identity.', `${command.map(quote).join(' ')} thread show ${quote(thread)} --json`);
  if (!Object.keys(project.scheduling?.schedules ?? {}).length) return step('scheduling', 'No sensor schedule exists; configure scheduling.schedules before starting the foreground scheduler.', 'i247 config reference');
  return schedulerStep(project, selector);
}

function schedulerStep(project: Project, selector: string): StartupStep {
  // schedule.lock alone cannot prove a live process; the scheduler has no owner receipt.
  let state: ScheduleState;
  try { state = JSON.parse(readFileSync(join(project.root, '.state/schedule.json'), 'utf8')) as ScheduleState; }
  catch { state = {}; }
  const receipts = Object.entries(project.scheduling!.schedules).flatMap(([id, schedule]) =>
    schedule.audience.map(audience => ({
      receipt: state[JSON.stringify([id, audience, resolveBinding(project, audience).threadId])],
      intervalMs: schedule.intervalSeconds * 1000,
    })));
  if (receipts.some(({ receipt }) => receipt?.failed === true)) return step('schedules', 'A scheduler receipt records failed or uncertain delivery. Check the scheduler error and repair its destination/access, then run the foreground loop in a dedicated terminal/service. It retries when the schedule is due; an uncertain send may be delivered twice. Rerun start after a successful pass clears the failure.', `i247 schedule loop ${selector}`);
  const recent = receipts.every(({ receipt, intervalMs }) =>
    receipt && Number.isFinite(receipt.at) && receipt.at <= Date.now() && Date.now() - receipt.at < intervalMs);
  return step(recent ? 'done' : 'schedules', recent ? 'Coordinator thread is readable and a recent scheduler pass is recorded. This observation does not prove an active agent turn or perpetual scheduler liveness.' : 'Coordinator thread is readable; no recent successful scheduler pass is recorded. Run the foreground loop in a dedicated terminal/service.', recent ? 'done' : `i247 schedule loop ${selector}`);
}

function coordinatorStep(role: string, selector: string, command: string[], root: string): StartupStep {
  return { ...step('coordinator-launch', 'No actual coordinator thread is recorded. Open the target in T3, select the configured coordinator profile, paste this prompt, then observe an existing actual thread and register it with state bind. i247 never launches agents.', `${command.map(quote).join(' ')} app ${quote(root)}`),
    prompt: `Act as the ${role} for this factory. Run i247 briefing ${selector} --role ${quote(role)} and follow its context pointers. Use your actual T3 thread ID for SESSION. Read i247 handover ${selector} --role ${quote(role)} --session "$T3CODE_THREAD_ID". Reconcile board, assignments and pending publications. Work only on explicit owner-approved scope. Ask for missing scope and delivery authority. Assign independent specialists through task-assign; never author their evidence. T3 owns execution. Register the observed thread with i247 state bind --key ${role} --value <actual-thread-id> --text <observation-source>, then run i247 start ${selector}.`,
  };
}

function startedThread(raw: string, thread: string) {
  try { return z.object({ thread: z.object({ threadId: z.literal(thread), runCount: z.number().int().positive() }) }).safeParse(JSON.parse(raw)).success; }
  catch { return false; }
}
