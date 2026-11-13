import { VerbRefusal } from './verb-refusal.js';

type Values = Record<string, string | undefined>;

function requirePublicationIdentity(command: string, values: Values, publishing: boolean, gate: boolean) {
  if (publishing && (!values.role?.trim() || !values.session?.trim())) {
    throw new VerbRefusal(`Run i247 ${command} --project ${values.project || '<project>'} --role <role> --session <thread> --pr ${values.pr || '<pr>'} --issue ${values.issue || '<issue>'}${gate ? ' --sha <full-sha>' : ''}`);
  }
 }

function requireStatusSelectors(values: Values, selector: string | undefined, positionals: string[], allowed: string[]) {
  if (!values.config || !values.project || !selector || !/^[1-9][0-9]*$/.test(selector) || !Number.isSafeInteger(Number(selector)) || positionals.length !== 1 || Object.keys(values).some(key => !allowed.includes(key))) throw new VerbRefusal('GitHub status requires config, project and positive issue/PR number; no database or extra arguments');
  if (values.issue !== undefined && (!/^[1-9][0-9]*$/.test(values.issue) || !Number.isSafeInteger(Number(values.issue)))) throw new VerbRefusal('Issue must be a positive safe integer');
  if (!values.issue) throw new VerbRefusal('GitHub commands require explicit ISSUE=N');
 }

function requirePublicationGuards(command: string, values: Values) {
  if ((values['prose-file'] === undefined) !== (values['expected-body-hash'] === undefined)) throw new VerbRefusal('Prose cleanup requires both prose-file and expected-body-hash');
  if (values['expected-body-hash'] !== undefined && !/^[a-f0-9]{64}$/.test(values['expected-body-hash'])) throw new VerbRefusal('Expected body hash must be full SHA-256');
  if (command === 'task-deliver' && (!values.sha || !/^[a-f0-9]{40}$/.test(values.sha))) throw new VerbRefusal('Guarded delivery requires exact full SHA');
 }

export function githubCommandInput(command: string, values: Values, positionals: string[]) {
  const task = command === 'task-status';
  const gate = command === 'pr-check' || command === 'task-deliver';
  const publishing = gate || command === 'pr-status-update';
  requirePublicationIdentity(command, values, publishing, gate);
  const selector = task ? values.issue : values.pr;
  const allowed = ['config', 'project', 'format', 'issue', ...(publishing ? ['role', 'session'] : []), ...(task ? ['attachments'] : ['pr']), ...(gate ? ['sha'] : command === 'pr-status-update' ? ['prose-file', 'expected-body-hash'] : [])];
  requireStatusSelectors(values, selector, positionals, allowed);
  requirePublicationGuards(command, values);
  return { task, gate, publishing, selector: selector! };
}
