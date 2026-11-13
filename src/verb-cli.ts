import { progressQuiet } from './command-progress.js';
import { checkoutCommands } from './task-checkout.js';
import { VerbRefusal } from './verb-refusal.js';
import { readFileSync } from 'node:fs';
import { loadConfig } from './config-file.js';
import { runTaskVerb } from './task-verbs.js';

export const verbCommands = ['task-assign', 'task-reconcile', 'task-start', 'task-result', 'review', 'decide', 'task-release', 'task-ready', 'task-cleanup', 'deliver'];

export function runVerbCommand(command: string, values: Record<string, string | undefined>, positionals: string[], write: (value: string) => void) {
  const input = meaningInput(command, values, positionals);
  const result = runTaskVerb(loadConfig(values.config!), { role: values.role!, sessionId: values.session! }, input, message => { if (!progressQuiet()) process.stderr.write(message); }, undefined, values.checkout);
  write(values.format === 'json' ? JSON.stringify(result) + '\n' : `next: ${command === 'task-assign' ? '' : result.alias + ': '}${result.next.replace(/[\r\n]+/g, ' ')}\n`);
}

function commandFields(command: string) {
  return command === 'task-assign' ? ['target-role', 'target-session'] : command === 'task-release' ? ['target-role'] : command === 'task-result' ? ['pr', 'summary'] : ['review', 'decide'].includes(command) ? ['pr', 'verdict', 'notes'] : command === 'deliver' ? ['pr'] : [];
}

function meaningInput(command: string, values: Record<string, string | undefined>, positionals: string[]) {
  const fields = commandFields(command);
  const allowed = ['config', 'project', 'role', 'session', 'issue', 'format', ...(checkoutCommands.includes(command) ? ['checkout'] : []), ...fields];
  if (positionals.length !== 1 || Object.keys(values).some(key => !allowed.includes(key)) || ['config', 'project', 'role', 'session', 'issue', ...fields].some(key => !values[key])) throw new VerbRefusal('Verb requires configured project, trusted role/session, issue and meaning arguments only');
  const number = (value: string) => {
    if (!/^[1-9][0-9]*$/.test(value)) throw new VerbRefusal('Issue/PR must be a positive integer');
    return Number(value);
  };
  const input: Record<string, unknown> = { command, projectId: values.project, issue: number(values.issue!) };
  for (const field of fields) {
    const value = values[field]!;
    input[field === 'target-role' ? 'targetRole' : field === 'target-session' ? 'targetSession' : field] = field === 'pr' ? number(value) : field === 'notes' ? readFileSync(value, 'utf8') : value;
  }
  return input;
}
