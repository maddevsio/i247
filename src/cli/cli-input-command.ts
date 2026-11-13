import type { CliContext } from './cli-input.js';
import * as findingOwner from '../findings/finding.js';
import * as taskEditOwner from '../task/task-edit.js';
import * as taskNewOwner from '../task/task-new.js';

export function runInputCommand(context: CliContext) {
  const { command, values, positionals, write } = context;
  if (command === 'finding') { findingOwner.runFinding(values, positionals, write); return true; }
  if (command === 'task-edit') { taskEditOwner.runTaskEdit(values, positionals, write); return true; }
  if (command === 'task-new') { taskNewOwner.runTaskNew(values, positionals, write); return true; }
  return false;
}

