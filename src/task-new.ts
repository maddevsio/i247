import { VerbRefusal } from './verb-refusal.js';
import { newTaskState } from './task-metadata.js';
import { requestedPriority } from './task-priority.js';
import { taskState } from './task-state.js';
import { readBodyState, replaceBodyState } from './github-body.js';
import { commandReceipt, finishCommand } from './command-receipt.js';
import { githubExec as execFileSync } from './github-process.js';
import { readFileSync } from 'node:fs';
import { issueWriter } from './finding-authority.js';
import { renderTaskNew } from './output/task-new.js';
import { type TaskCommand, english, translations, taskInput, taskText, references, renderTaskTemplate } from './task-template.js';

/** Validate the entire request and referenced issues before the single creation write. Never retry an uncertain POST automatically. */
export const runTaskNew: TaskCommand = (values, positionals, write) => {
  const { role, project, readiness, title, repository, body, label, payload } = prepareCreation(values, positionals);
  if (values['dry-run']) {
    const preview = { dryRun: true, repository, language: project.language, ...payload };
    write(values.format === 'json' ? `${JSON.stringify({ dryRun: true, label, repository, next: 'Inspect the body below; run without --dry-run to create the issue.' })}\n` : renderTaskNew(preview));
    return;
  }
  const now = new Date().toISOString();
  let command = commandReceipt({ role, sessionId: String(values.session) }, {
    verb: 'task-new', issue: 0, pr: null, head: null, alias: role,
    recovery: `Inspect GitHub for the created issue before explicitly repeating the original task-new request (--input-file ${String(values['input-file'])})`,
  }, payload, now);
  let state = newTaskState(`https://github.com/${repository}/issues/0`, body, now);
  state.requests.push(command);
  payload.body = replaceBodyState(body, state, readiness.metadataBudgetBytes);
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
    const completedBody = replaceBodyState(preflight.body, state, readiness.metadataBudgetBytes);
    execFileSync('gh', ['api', '--method', 'PATCH', endpoint, '--input', '-'], { encoding: 'utf8', input: JSON.stringify({ body: completedBody }) });
    const observed = JSON.parse(execFileSync('gh', ['api', endpoint], { encoding: 'utf8' })) as { body: string };
    if (observed.body !== completedBody) throw new Error('Task creation receipt readback mismatch; inspect the created issue before retrying task-new');
  }
  const receipt = { repository, label, issue: result };
  write(values.format === 'json' ? `${JSON.stringify({ issue: result.number, url: result.html_url, label, repository, next: 'Read task-status for the created issue before assigning work.' })}\n` : renderTaskNew(receipt));
};

function requireCreationFields(values: Parameters<TaskCommand>[0], positionals: string[]) {
  const allowed = ['config', 'project', 'role', 'session', 'title', 'input-file', 'text', 'parent', 'depends', 'blocks', 'found-in', 'dry-run', 'format', 'state', 'priority'];
  if (positionals.length !== 1 || Object.keys(values).some(key => !allowed.includes(key)) ||
      !values.config || !values.project || !values.role || !values.session || !values.title || !(values['input-file'] || values.text)) throw new VerbRefusal('task-new requires config, project, trusted role/session, title and input-file; no extra arguments');
}

function prepareCreation(values: Parameters<TaskCommand>[0], positionals: string[]) {
  requireCreationFields(values, positionals);
  const requestedState = taskState(values.state === 'ready' ? 'auto' : values.state);
  const { role, project, readiness } = issueWriter(values);
  const priority = requestedState === 'backlog' && values.priority === undefined ? null : requestedPriority(project.priorities, values.priority ?? '');
  const title = String(values.title).trim();
  if (!title || title.length > 256 || Array.from(title).some(character => character.charCodeAt(0) < 32)) throw new VerbRefusal('Title must be non-empty, single-line and at most 256 characters');
  const locale = translations[project.language] ?? english;
  const links = [references(values.parent as string | undefined, 'Parent'), references(values.depends as string | undefined, 'Depends on'), references(values.blocks as string | undefined, 'Blocks')];
  const foundIn = references(values['found-in'] as string | undefined, 'Found in');
  if (foundIn.length > 1) throw new VerbRefusal('Found in requires one finding');
  if (foundIn.length) links.push(foundIn);
  const { text } = taskInput((values.text as string | undefined) ?? readFileSync(String(values['input-file']), 'utf8'), locale, links);
  const repository = readiness.repository;
  const { body, ready } = renderTaskTemplate(repository, locale, taskText(text, locale, project.policy.taskInputBytes), links);
  const label = requestedState === 'backlog' ? project.policy.taskBacklogLabel : ready ? project.policy.taskReadyLabel : project.policy.taskWaitingLabel;
  const payload = { title, body, labels: [label, ...(priority === null ? [] : [`priority:${priority}`])] };
  return { role, project, readiness, title, repository, body, label, payload };
}
