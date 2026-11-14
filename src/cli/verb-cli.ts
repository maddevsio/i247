import { progressQuiet } from './command-progress.js';
import { checkoutCommands } from '../task/task-checkout.js';
import { VerbRefusal } from './verb-refusal.js';
import { readFileSync } from 'node:fs';
import { loadConfig } from '../config/config-file.js';
import { runTaskVerb } from '../task/task-verbs.js';

export function runVerbCommand(command: string, values: Record<string, string | undefined>, positionals: string[], write: (value: string) => void) {
  const input = meaningInput(command, values, positionals);
  const result = runTaskVerb(loadConfig(values.config!), { role: values.role!, sessionId: values.session! }, input, message => { if (!progressQuiet()) process.stderr.write(message); }, undefined, values.checkout);
  write(values.format === 'json' ? JSON.stringify(result) + '\n' : `next: ${command === 'task-assign' ? '' : result.alias + ': '}${result.next.replace(/[\r\n]+/g, ' ')}\n`);
}

function commandFields(command: string) {
  return command === 'task-triage' ? ['action', 'reason'] : command === 'task-assign' ? ['target-role', 'target-session'] : command === 'task-release' ? ['target-role'] : command === 'task-impl' ? ['pr', 'summary'] : ['review', 'decide'].includes(command) ? ['pr', 'verdict', 'notes'] : command === 'deliver' ? ['pr'] : [];
}

function meaningInput(command: string, values: Record<string, string | undefined>, positionals: string[]) {
  const fields = commandFields(command);
  const allowed = ['config', 'project', 'role', 'session', 'issue', 'format', 'text', ...(checkoutCommands.includes(command) ? ['checkout'] : []), ...fields, ...(command === 'task-impl' ? ['notes', 'ac-evidence'] : [])];
  if (positionals.length !== 1 || Object.keys(values).some(key => !allowed.includes(key)) || ['config', 'project', 'role', 'session', 'issue', ...fields].some(key => !(key === 'notes' ? values.notes || values.text : values[key]))) throw new VerbRefusal('Verb requires configured project, trusted role/session, issue and meaning arguments only');
  const input: Record<string, unknown> = { command, projectId: values.project, issue: Number(values.issue!) };
  for (const field of fields) {
    const value = values[field]!;
    input[field === 'target-role' ? 'targetRole' : field === 'target-session' ? 'targetSession' : field] = field === 'pr' ? Number(value) : field === 'notes' ? values.text ?? readFileSync(value, 'utf8') : value;
  }
  if (command === 'task-impl') implementationFields(input, values);
  return input;
}

function implementationFields(input: Record<string, unknown>, values: Record<string, string | undefined>) {
  if (values.notes !== undefined) input.notes = values.notes;
  if (values['ac-evidence'] !== undefined) {
    try { input.acEvidence = JSON.parse(values['ac-evidence']); } catch { throw new VerbRefusal('ac-evidence requires a JSON array'); }
  }
}
