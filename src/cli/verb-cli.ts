import { recordStartedSession } from '../task/session-binding.js';
import { deliverWithCi } from '../task/task-delivery-ci.js';
import { progressQuiet } from '../platform/command-progress.js';
import { checkoutCommands } from '../task/task-checkout.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { readFileSync } from 'node:fs';
import { loadConfig } from '../config/config-file.js';
import { runTaskVerb } from '../task/task-verbs.js';

export function runVerbCommand(command: string, values: Record<string, string | undefined>, positionals: string[], write: (value: string) => void) {
  const input = meaningInput(command, values, positionals);
  const config = loadConfig(values.config!);
  const actor = { role: values.role!, sessionId: values.session! };
  const output = (result: ReturnType<typeof runTaskVerb>) => {
    if (command === 'task-start' && result.requestId) {
      try { recordStartedSession(config, actor, values.issue!, result.requestId); }
      catch { process.stderr.write('Session registry unavailable; assignment publication succeeded. Observe state status and explicitly register the actual session.\n'); }
    }
    const commandLine = result.start?.nextCommand;
    write(values.format === 'json' ? JSON.stringify(result) + '\n' : `${commandLine ? `placement command: ${commandLine}\n` : ''}next: ${command === 'task-assign' ? '' : result.alias + ': '}${result.next.replace(/[\r\n]+/g, ' ')}\n`);
  };
  if (command === 'deliver' && config.delivery.freshness !== 'head-contains-base') return deliverWithCi(config, actor, input).then(output);
  output(runTaskVerb(config, actor, input, message => { if (!progressQuiet()) process.stderr.write(message); }, undefined, values.checkout));
}

function commandFields(command: string) {
  return command === 'task-triage' ? ['action', 'reason'] : command === 'task-assign' ? ['target-role', 'target-session'] : command === 'task-release' ? ['target-role'] : command === 'task-impl' ? ['pr', 'summary'] : ['review', 'decide'].includes(command) ? ['pr', 'verdict', 'notes'] : command === 'deliver' ? ['pr'] : [];
}

function meaningInput(command: string, values: Record<string, string | undefined>, positionals: string[]) {
  const fields = commandFields(command);
  const allowed = ['config', 'project', 'role', 'session', 'issue', 'format', 'text', ...(checkoutCommands.includes(command) ? ['checkout'] : []), ...fields, ...(['decide', 'task-assign'].includes(command) ? ['purpose'] : []), ...(command === 'task-impl' ? ['notes', 'ac-evidence'] : [])];
  if (positionals.length !== 1 || Object.keys(values).some(key => !allowed.includes(key)) || ['config', 'project', 'role', 'session', 'issue', ...fields].some(key => !(key === 'notes' ? values.notes || values.text : values[key]))) throw new VerbRefusal('Verb requires configured project, trusted role/session, issue and meaning arguments only');
  const input: Record<string, unknown> = { command, projectId: values.project, issue: Number(values.issue!) };
  for (const field of fields) {
    const value = values[field]!;
    input[field === 'target-role' ? 'targetRole' : field === 'target-session' ? 'targetSession' : field] = field === 'pr' ? Number(value) : field === 'notes' ? values.text ?? readFileSync(value, 'utf8') : value;
  }
  optionalFields(command, input, values);
  return input;
}

function optionalFields(command: string, input: Record<string, unknown>, values: Record<string, string | undefined>) {
  if (['decide', 'task-assign'].includes(command) && values.purpose !== undefined) input.purpose = values.purpose;
  if (command !== 'task-impl') return;
  if (values.notes !== undefined) input.notes = values.notes;
  if (values['ac-evidence'] !== undefined) {
    try { input.acEvidence = JSON.parse(values['ac-evidence']); } catch { throw new VerbRefusal('ac-evidence requires a JSON array'); }
  }
}
