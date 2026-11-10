import { loadConfig } from './config-file.js';
import { observePr } from './pr-observation.js';
import { prStatus, readinessMarkdown, publishReadiness } from './pr-status.js';
import { projectTaskStatus, taskStatusMarkdown } from './task-status.js';

/** Read-only projections and the one explicitly named publication command share strict selectors. */
export function runGithubCommand(command: string, values: Record<string, string | undefined>, positionals: string[], write: (value: string) => void): void {
  const task = command === 'task-status';
  const selector = task ? values.issue : values.pr;
  if (!values.config || !values.project || !selector || !/^[1-9][0-9]*$/.test(selector) || !Number.isSafeInteger(Number(selector)) || positionals.length !== 1 || values.db !== undefined || values.role !== undefined || values.session !== undefined || (task ? values.pr !== undefined : values.issue !== undefined)) throw new Error('GitHub status requires config, project and positive issue/PR number; no database, role, session or extra arguments');
  if (values.format !== 'markdown' && values.format !== 'json') throw new Error('GitHub status format must be markdown or json');
  const config = loadConfig(values.config);
  const project = Object.hasOwn(config.projects, values.project) ? config.projects[values.project] : undefined;
  if (!project?.githubReadiness) throw new Error('Project has no configured GitHub readiness contract');
  const settings = project.githubReadiness;
  if (task) {
    const status = projectTaskStatus(settings, Number(selector));
    write(`${values.format === 'markdown' ? taskStatusMarkdown(status) : JSON.stringify(status, null, 2)}\n`);
  } else if (command === 'pr-status-update') {
    write(`${JSON.stringify(publishReadiness(settings, Number(selector)), null, 2)}\n`);
  } else {
    const status = prStatus(settings, observePr(settings, Number(selector)));
    write(`${values.format === 'markdown' ? readinessMarkdown(status) : JSON.stringify(status, null, 2)}\n`);
  }
}
