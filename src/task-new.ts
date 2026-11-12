import { VerbRefusal } from './verb-refusal.js';
import { newTaskState } from './task-metadata.js';
import { taskState } from './task-state.js';
import { readBodyState, replaceBodyState } from './github-body.js';
import { commandReceipt, finishCommand } from './command-receipt.js';
import { githubExec as execFileSync } from './github-process.js';
import { readFileSync } from 'node:fs';
import { loadConfig } from './config-file.js';
import { authorize } from './authorization.js';
import { renderTaskNew } from './output/task-new.js';
import { type TaskCommand, english, translations, taskInput, taskText, references, renderTaskTemplate } from './task-template.js';

/** Validate the entire request and referenced issues before the single creation write. Never retry an uncertain POST automatically. */
export const runTaskNew: TaskCommand = (values, positionals, write) => {
  const allowed = ['config', 'project', 'role', 'session', 'title', 'input-file', 'parent', 'depends', 'blocks', 'dry-run', 'format', 'state'];
  if (positionals.length !== 1 || Object.keys(values).some(key => !allowed.includes(key)) ||
      !values.config || !values.project || !values.role || !values.session || !values.title || !values['input-file']) throw new VerbRefusal('task-new requires config, project, trusted role/session, title and input-file; no extra arguments');
  const requestedState = taskState(values.state);
  const config = loadConfig(String(values.config));
  const role = String(values.role);
  authorize(config, { role, sessionId: String(values.session) }, 'github.update');
  if (role !== config.topology.coordinator) throw new VerbRefusal('Only the configured coordinator may create tasks');
  const project = Object.hasOwn(config.projects, String(values.project)) ? config.projects[String(values.project)] : undefined;
  if (!project?.githubReadiness) throw new VerbRefusal('Project has no configured GitHub repository');
  const title = String(values.title).trim();
  if (!title || title.length > 256 || Array.from(title).some(character => character.charCodeAt(0) < 32)) throw new VerbRefusal('Title must be non-empty, single-line and at most 256 characters');
  const locale = translations[project.language] ?? english;
  const links = [references(values.parent as string | undefined, 'Parent'), references(values.depends as string | undefined, 'Depends on'), references(values.blocks as string | undefined, 'Blocks')];
  const { text } = taskInput(readFileSync(String(values['input-file']), 'utf8'), locale, links);
  const repository = project.githubReadiness.repository;
  const { body, ready } = renderTaskTemplate(repository, locale, taskText(text, locale), links);
  const label = requestedState === 'backlog' ? 'backlog' : ready ? 'ready' : 'waiting';
  const payload = { title, body, labels: [label] };
  if (values['dry-run']) {
    const preview = { dryRun: true, repository, language: project.language, ...payload };
    write(values.format === 'json' ? `${JSON.stringify({ dryRun: true, label, repository, next: 'Inspect the body below; run without DRY_RUN=1 to create the issue.' })}\n` : renderTaskNew(preview));
    return;
  }
  const now = new Date().toISOString();
  let command = commandReceipt({ role, sessionId: String(values.session) }, {
    verb: 'task-new', issue: 0, pr: null, head: null, alias: role,
    recovery: `Inspect GitHub for the created issue before explicitly repeating the original task-new request (INPUT=${String(values['input-file'])})`,
  }, payload, now);
  let state = newTaskState(`https://github.com/${repository}/issues/0`, body, now);
  state.requests.push(command);
  payload.body = replaceBodyState(body, state, project.githubReadiness.metadataBudgetBytes);
  const existing = execFileSync('gh', ['api', '--paginate', '--jq', '.[]', `repos/${repository}/issues?state=open&per_page=100`], { encoding: 'utf8' })
    .split('\n').filter(line => line.trim()).map(line => JSON.parse(line) as { title: string; number: number; html_url: string; body: string });
  const found = existing.find(issue => issue.title === title && readBodyState(issue.body, issue.html_url)?.requests.some(receipt => receipt.digest === command.digest && receipt.command?.verb === 'task-new'));
  const result = found ?? JSON.parse(execFileSync('gh', ['api', '--method', 'POST', `repos/${repository}/issues`, '--input', '-'], { encoding: 'utf8', input: JSON.stringify(payload) })) as { number: number; html_url: string };
  const endpoint = `repos/${repository}/issues/${result.number}`;
  const preflight = JSON.parse(execFileSync('gh', ['api', endpoint], { encoding: 'utf8' })) as { body: string };
  if (preflight.body !== (found?.body ?? payload.body)) throw new Error('Created issue changed before receipt completion; inspect before retrying task-new');
  if (found) {
    state = readBodyState(preflight.body, result.html_url)!;
    command = state.requests.find(receipt => receipt.digest === command.digest)!;
  }
  if (!found || command.command!.finishedAt === null) {
    state.issue = result.html_url;
    command.command!.issue = result.number;
    finishCommand(command, new Date().toISOString(), 0);
    state.updatedAt = command.command!.finishedAt!;
    state.version++;
    const completedBody = replaceBodyState(preflight.body, state, project.githubReadiness.metadataBudgetBytes);
    execFileSync('gh', ['api', '--method', 'PATCH', endpoint, '--input', '-'], { encoding: 'utf8', input: JSON.stringify({ body: completedBody }) });
    const observed = JSON.parse(execFileSync('gh', ['api', endpoint], { encoding: 'utf8' })) as { body: string };
    if (observed.body !== completedBody) throw new Error('Task creation receipt readback mismatch; inspect the created issue before retrying task-new');
  }
  const receipt = { repository, label, issue: result };
  write(values.format === 'json' ? `${JSON.stringify({ issue: result.number, url: result.html_url, label, repository, next: 'Read task-status for the created issue before assigning work.' })}\n` : renderTaskNew(receipt));
};
