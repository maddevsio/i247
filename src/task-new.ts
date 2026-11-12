import { VerbRefusal } from './verb-refusal.js';
import { createHash } from 'node:crypto';
import { readBodyState, replaceBodyState, type BodyState } from './github-body.js';
import { commandReceipt, finishCommand } from './command-receipt.js';
import { githubExec as execFileSync } from './github-process.js';
import { readFileSync } from 'node:fs';
import { loadConfig } from './config-file.js';
import { authorize } from './authorization.js';
import { renderTaskNew } from './output/task-new.js';
import { type TaskCommand, english, translations, taskInput, taskText, references, renderTaskTemplate } from './task-template.js';

/** Validate the entire request and referenced issues before the single creation write. Never retry an uncertain POST automatically. */
export const runTaskNew: TaskCommand = (values, positionals, write) => {
  const allowed = ['config', 'project', 'role', 'session', 'title', 'input-file', 'parent', 'depends', 'blocks', 'found-in', 'dry-run', 'format'];
  if (positionals.length !== 1 || Object.keys(values).some(key => !allowed.includes(key)) ||
      !values.config || !values.project || !values.role || !values.session || !values.title || !values['input-file']) throw new VerbRefusal('task-new requires config, project, trusted role/session, title and input-file; no extra arguments');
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
  const foundIn = references(values['found-in'] as string | undefined, 'Found in');
  if (foundIn.length > 1) throw new VerbRefusal('Found in requires one finding');
  if (foundIn.length) links.push(foundIn);
  const { text } = taskInput(readFileSync(String(values['input-file']), 'utf8'), locale, links);
  const repository = project.githubReadiness.repository;
  const { body, ready } = renderTaskTemplate(repository, locale, taskText(text, locale), links);
  const label = ready ? 'ready' : 'waiting';
  const payload = { title, body, labels: [label] };
  if (values['dry-run']) {
    const preview = { dryRun: true, repository, language: project.language, ...payload };
    write(values.format === 'json' ? `${JSON.stringify(preview)}\n` : renderTaskNew(preview));
    return;
  }
  const now = new Date().toISOString();
  let command = commandReceipt({ role, sessionId: String(values.session) }, {
    verb: 'task-new', issue: 0, pr: null, head: null, alias: role,
    recovery: `Inspect GitHub for the created issue before explicitly repeating the original task-new request (INPUT=${String(values['input-file'])})`,
  }, payload, now);
  let state: BodyState = { schemaVersion: 1, version: 1, issue: `https://github.com/${repository}/issues/0`, updatedAt: now,
    requirements: { algorithm: 'sha256', hash: createHash('sha256').update(body.trim()).digest('hex'), snapshot: body.trim() },
    assignment: null, binding: null, progress: null, decisionAssignments: [], decisions: [], requirementsHistory: [],
    legacy: { disposition: 'historical-provenance-only', references: [] }, requests: [command] };
  payload.body = replaceBodyState(body, state, project.githubReadiness.metadataBudgetBytes);
  const existing = JSON.parse(execFileSync('gh', ['api', '--paginate', '--slurp', `repos/${repository}/issues?state=open&per_page=100`], { encoding: 'utf8' })) as { title: string; number: number; html_url: string; body: string }[][];
  const found = existing.flat().find(issue => issue.title === title && readBodyState(issue.body, issue.html_url)?.requests.some(receipt => receipt.digest === command.digest && receipt.command?.verb === 'task-new'));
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
  write(values.format === 'json' ? `${JSON.stringify(receipt)}\n` : renderTaskNew(receipt));
};
