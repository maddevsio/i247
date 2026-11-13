import type { CliContext } from './cli-input.js';
import { runInputCommand } from './cli-input-command.js';
import { cliHandlers } from './cli-handlers.js';
import { runGithubCommand } from '../github/github-cli.js';
import { runVerbCommand, verbCommands } from './verb-cli.js';
import { runCliRuntime } from './cli-runtime.js';
import { admitCliWriter } from './cli-admission.js';

export function runContext(context: CliContext): void | Promise<void> {
  const { write } = context;
  const { command, values, positionals } = context;
  if (command.startsWith('harness-')) return runCliRuntime(context);
  admitCliWriter(context);
  if (runInputCommand(context)) return;
  if (verbCommands.includes(command)) {
    runVerbCommand(command, values as Record<string, string | undefined>, positionals, write);
    return;
  }
  if (['pr-status', 'pr-status-update', 'task-status', 'pr-check', 'task-deliver'].includes(command)) {
    return runGithubCommand(command, values as Record<string, string | undefined>, positionals, write);
  }
  return cliHandlers[command](context);
}
