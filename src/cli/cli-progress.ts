import { withPhaseProgress, withQuietProgress } from '../platform/command-progress.js';
import { githubProgressCounters } from '../github/github-progress.js';
import type { CliContext } from './cli-input.js';

/** Consume the global flag before the command's own strict argument validation. */
export function withCliProgress(context: CliContext, execute: () => void | Promise<void>) {
  const quiet = context.values.quiet ?? false;
  delete context.values.quiet;
  return withQuietProgress(quiet, () => {
    return ['deliver', 'task-assign', 'task-impl', 'review', 'decide', 'deliver-queue', 'ci-status', 'ci-dispatch', 'handover', 'board', 'harness-update', 'harness-install', 'update', 'rollback'].includes(context.command)
      ? withPhaseProgress(context.command, execute, { counters: githubProgressCounters }) : execute();
  });
}
