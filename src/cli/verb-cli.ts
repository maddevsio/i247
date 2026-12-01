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
  if (command === 'deliver' && config.t3?.management) return import('../delivery/workflow-delivery.js').then(async ({ deliverWorkflow }) => {
    const result = await deliverWorkflow(config, actor, input, values.config!);
    write(values.format === 'json' ? JSON.stringify(result) + '\n' : `next: ${result.alias}: ${result.next}\n`);
  });
  const output = (result: Pick<ReturnType<typeof runTaskVerb>, 'alias' | 'next' | 'requestId' | 'start'>) => {
    if (command === 'task-start' && result.requestId) {
      try { recordStartedSession(config, actor, values.issue!, result.requestId); }
      catch { process.stderr.write('Session registry unavailable; assignment publication succeeded. Observe state status and explicitly register the actual session.\n'); }
    }
    const commandLine = result.start?.nextCommand;
    write(values.format === 'json' ? JSON.stringify(result) + '\n' : `${commandLine ? `placement command: ${commandLine}\n` : ''}next: ${command === 'task-assign' ? '' : result.alias + ': '}${result.next.replace(/[\r\n]+/g, ' ')}\n`);
  };
  if (command === 'deliver' && config.delivery.freshness !== 'head-contains-base') return deliverWithCi(config, actor, input).then(output);
  const legacy = () => output(runTaskVerb(config, actor, input, message => { if (!progressQuiet()) process.stderr.write(message); }, undefined, values.checkout));
  if (command !== 'task-reconcile' || !config.t3?.management || config.id !== input.projectId) return legacy();
  return import('../task/workflow-requirements.js').then(async ({ reconcileWorkflowRequirements }) => {
    const result = await reconcileWorkflowRequirements(config, values.config!, actor, Number(input.issue));
    if (result) output(result);
    else legacy();
  });
}

function commandFields(command: string) {
  switch (command) {
    case 'task-triage': return ['action', 'reason'];
    case 'task-assign': return ['target-role', 'target-session'];
    case 'task-release': return ['target-role'];
    case 'task-impl': return ['pr', 'summary'];
    case 'review':
    case 'decide': return ['pr', 'verdict', 'notes'];
    case 'deliver': return ['pr'];
    default: return [];
  }
}

function meaningInput(command: string, values: Record<string, string | undefined>, positionals: string[]) {
  const fields = commandFields(command);
  const allowed = ['config', 'project', 'role', 'session', 'issue', 'format', 'text', ...(checkoutCommands.includes(command) ? ['checkout'] : []), ...fields, ...(['decide', 'task-assign'].includes(command) ? ['purpose'] : []), ...(command === 'task-impl' ? ['notes', 'ac-evidence'] : [])];
  if (positionals.length !== 1 || Object.keys(values).some(key => !allowed.includes(key)) || ['config', 'project', 'role', 'session', 'issue', ...fields].some(key => !(key === 'notes' ? values.notes || values.text : values[key]))) throw new VerbRefusal('Verb requires configured project, trusted role/session, issue and meaning arguments only');
  const input: Record<string, unknown> = { command, projectId: values.project, issue: Number(values.issue!) };
  for (const field of fields) {
    const value = values[field]!;
    const targetField = field === 'target-role' ? 'targetRole' : field;
    const key = field === 'target-session' ? 'targetSession' : targetField;
    if (field === 'pr') input[key] = Number(value);
    else if (field === 'notes') input[key] = values.text ?? readFileSync(value, 'utf8');
    else input[key] = value;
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
