import { showOwnerReport } from './owner-report.js';
import { runMetadataMigration } from './metadata-command.js';
import { runAdrCli } from './adr-cli.js';
import { showGithubInventory } from './github-inventory.js';
import * as findingOwner from './finding.js';
import { runGithubCommand } from './github-cli.js';
import * as taskEditOwner from './task-edit.js';
import * as taskNewOwner from './task-new.js';
import { runVerbCommand, verbCommands } from './verb-cli.js';
import { cliHelp } from './cli-help.js';
import { runCliRuntime } from './cli-runtime.js';
import { VerbRefusal } from './verb-refusal.js';

import { admitCliWriter, validateCliSelectors } from './cli-admission.js';
import { dispatchCliCi, showCliCi } from './cli-ci.js';
import { deliverCliQueue } from './cli-delivery-queue.js';
import { showCliCapacity, verifyCliRevision } from './cli-execution.js';
import { callGithubTool } from './cli-github-call.js';
import { cliInput, type CliContext } from './cli-input.js';
import { showBoard, showBriefing, showCommandHelp, showHandover } from './cli-read.js';
import { withThrottleCommand } from './throttle-command.js';
import * as cliProgress from './cli-progress.js';

const handlers: Record<string, (context: CliContext) => void | Promise<void>> = {
  adr: runAdrCli,
  'owner-report': showOwnerReport,
  'command-help': showCommandHelp,
  'github-inventory': showGithubInventory,
  'github-call': callGithubTool,
  board: showBoard,
  'ci-dispatch': dispatchCliCi,
  'ci-status': showCliCi,
  capacity: showCliCapacity,
  'deliver-queue': deliverCliQueue,
  handover: showHandover,
  briefing: showBriefing,
  verify: verifyCliRevision,
};

function runInputCommand(context: CliContext) {
  const { command, values, positionals, write } = context;
  if (command === 'metadata-migrate') { runMetadataMigration(values, positionals, write); return true; }
  if (command === 'finding') { findingOwner.runFinding(values, positionals, write); return true; }
  if (command === 'task-edit') { taskEditOwner.runTaskEdit(values, positionals, write); return true; }
  if (command === 'task-new') { taskNewOwner.runTaskNew(values, positionals, write); return true; }
  return false;
}

/** CLI commands use the same schemas, identity binding and domain authorization. */
export function runCli(args: string[], write: (text: string) => void): void | Promise<void> {
  const context = cliInput(args, write);
  if (context.values.help || context.command === 'help' || context.command === undefined) { context.write(cliHelp(context.command)); return; }
  return cliProgress.withCliProgress(context, () => withThrottleCommand(context, () => runContext(context)));
}

function runContext(context: CliContext): void | Promise<void> {
  const { write } = context;
  const { command, values, positionals } = context;
  if (command.startsWith('harness-')) return runCliRuntime(context);
  admitCliWriter(context);
  if (runInputCommand(context)) return;
  validateCliSelectors(context);
  if (verbCommands.includes(command)) {
    runVerbCommand(command, values as Record<string, string | undefined>, positionals, write);
    return;
  }
  if (['pr-status', 'pr-status-update', 'task-status', 'pr-check', 'task-deliver'].includes(command)) {
    return runGithubCommand(command, values as Record<string, string | undefined>, positionals, write);
  }
  if (Object.hasOwn(handlers, command)) return handlers[command](context);
  throw new VerbRefusal('Unknown command; use i247 help');
}
