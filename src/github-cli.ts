import { readFileSync } from 'node:fs';
import { loadConfig } from './config-file.js';
import { observePr, selectReadiness } from './pr-observation.js';
import { prStatus, readinessMarkdown, publishReadiness, prCheck, observeCi } from './pr-status.js';
import { taskBrief } from './task-brief.js';
import { projectTaskStatus, taskStatusMarkdown } from './task-status.js';

/** Public projections, publisher and delivery gate share one explicit configured contract. */
export function runGithubCommand(command: string, values: Record<string, string | undefined>, positionals: string[], write: (value: string) => void): void {
  const task = command === 'task-status';
  const gate = command === 'pr-check' || command === 'task-deliver';
  const selector = task ? values.issue : values.pr;
  const allowed = ['config', 'project', 'format', 'issue', ...(task ? [] : ['pr']), 'contract', ...(gate ? ['sha'] : command === 'pr-status-update' ? ['prose-file', 'expected-body-hash'] : [])];
  if (!values.config || !values.project || !selector || !/^[1-9][0-9]*$/.test(selector) || !Number.isSafeInteger(Number(selector)) || positionals.length !== 1 || Object.keys(values).some(key => !allowed.includes(key))) throw new Error('GitHub status requires config, project and positive issue/PR number; no database, role, session or extra arguments');
  if (values.issue !== undefined && (!/^[1-9][0-9]*$/.test(values.issue) || !Number.isSafeInteger(Number(values.issue)))) throw new Error('Issue must be a positive safe integer');
  if (!task && !values.issue && !values.contract) throw new Error('PR commands require explicit ISSUE=N or CONTRACT=name; no implicit pilot scope');
  if (values.format !== 'markdown' && values.format !== 'json' && !(task && values.format === 'brief')) throw new Error('GitHub status format must be markdown or json, or brief for task-status');
  if ((values['prose-file'] === undefined) !== (values['expected-body-hash'] === undefined)) throw new Error('Prose cleanup requires both prose-file and expected-body-hash');
  if (values['expected-body-hash'] !== undefined && !/^[a-f0-9]{64}$/.test(values['expected-body-hash'])) throw new Error('Expected body hash must be full SHA-256');
  if (command === 'task-deliver' && (!values.sha || !/^[a-f0-9]{40}$/.test(values.sha))) throw new Error('Guarded delivery requires exact full SHA');
  const config = loadConfig(values.config);
  const project = Object.hasOwn(config.projects, values.project) ? config.projects[values.project] : undefined;
  if (!project?.githubReadiness) throw new Error('Project has no configured GitHub readiness contract');
  const settings = selectReadiness(project.githubReadiness, values.contract, values.issue === undefined ? undefined : Number(values.issue));
  if (task) {
    const status = projectTaskStatus(settings, Number(selector));
    write(values.format === 'brief' ? taskBrief(status, { project: values.project, config: values.config }) : `${values.format === 'markdown' ? taskStatusMarkdown(status) : JSON.stringify(status, null, 2)}\n`);
  } else if (gate) {
    const result = prCheck(settings, Number(selector), values.sha);
    write(`${JSON.stringify(result, null, 2)}\n`);
    if (!result.ready) throw new Error('Delivery blocked; publication is separate from candidate readiness');
  } else if (command === 'pr-status-update') {
    const prose = values['prose-file'] === undefined ? undefined : { text: readFileSync(values['prose-file'], 'utf8'), expectedBodyHash: values['expected-body-hash']! };
    write(`${JSON.stringify(publishReadiness(settings, Number(selector), undefined, prose), null, 2)}\n`);
  } else {
    const facts = observePr(settings, Number(selector));
    const status = prStatus(settings, facts, observeCi(settings, facts));
    write(`${values.format === 'markdown' ? readinessMarkdown(status) : JSON.stringify(status, null, 2)}\n`);
  }
}
