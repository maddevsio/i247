import { admissionLabel } from './task-edit-state.js';
import { alias as roleAlias } from '../bootstrap/message-alias.js';
import * as nativeTasks from './task-native.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { newTaskState } from './task-metadata.js';
import { requestedPriority } from '../config/task-priority.js';
import { taskState } from './task-state.js';
import { readBodyState, readStoredBodyState, replaceBodyState } from '../publication/github-body.js';
import { commandReceipt, finishCommand } from '../cli/command-receipt.js';
import { githubExec as execFileSync } from '../github/github-process.js';
import { readFileSync } from 'node:fs';
import { issueWriter } from '../findings/finding-authority.js';
import { taskProvenance } from './task-provenance.js';
import { renderTaskNew } from '../output/task-new.js';
import { type TaskCommand, taskText } from './task-template.js';
import { taskHeadings } from '../config/task-headings.js';
import { taskFieldsDriver } from '../task-fields/task-fields-driver.js';
import { adoptLabelsPublication, ensureLabel } from '../task-fields/labels-write.js';
import { requirementsText } from '../cli/markdown-source.js';
import type { BodyState } from '../publication/github-body.js';

const maximumTitleLength = 256;
const firstPrintableAscii = 32;
type CreatedIssue = { number: number; html_url: string };
type CreationSnapshot = { body: string; labels: { name: string }[] };

/** Validate the entire request and referenced issues before the single creation write. Never retry an uncertain POST automatically. */
export const runTaskNew: TaskCommand = (values, positionals, write) => {
  const creation = prepareCreation(values, positionals);
  const { config, role, project, readiness, title, repository, body, label, payload, intent, requestedState } = creation;
  if (values['dry-run']) {
    const preview = { dryRun: true, repository, language: project.language, native: nativeTasks.taskNativeKey(intent), ...payload, labels: [label] };
    write(values.format === 'json' ? `${JSON.stringify({ dryRun: true, label, repository, body, native: nativeTasks.taskNativeKey(intent), next: 'Inspect the body below; run without --dry-run to create the issue.' })}\n` : renderTaskNew(preview));
    return;
  }
  const now = new Date().toISOString();
  let command = commandReceipt({ role, sessionId: String(values.session) }, {
    verb: 'task-new', issue: 0, pr: null, head: null, alias: roleAlias(config, role),
    recovery: `Inspect GitHub for the created issue before explicitly repeating the original task-new request (--input-file ${String(values['input-file'])})`,
  }, { title, body, requestedState, native: nativeTasks.taskNativeKey(intent) }, now);
  let state = newTaskState(`https://github.com/${repository}/issues/0`, body, now);
  state.requests.push(command);
  payload.body = replaceBodyState(body, state, readiness.metadataBudgetBytes);
  const found = findCreation(repository, title, command.digest);
  if (!found) ensureCreationLabels(project, repository, label);
  const result = found?.issue ?? JSON.parse(execFileSync('gh', ['api', '--method', 'POST', `repos/${repository}/issues`, '--input', '-'], { encoding: 'utf8', input: JSON.stringify(payload) })) as CreatedIssue;
  const endpoint = `repos/${repository}/issues/${result.number}`;
  const preflight = readCreation(endpoint);
  if (preflight.body !== (found?.issue.body ?? payload.body)) throw new VerbRefusal(`Issue #${result.number} body changed before receipt completion; inspect before retrying task-new`);
  if (found) ({ state, command } = recoverCreation(creation, found));
  if (!found || command.command!.finishedAt === null) {
    completeCreation(creation, result, { endpoint, preflight, state, command }, String(values.session));
  }
  const receipt = { repository, label, issue: result };
  write(values.format === 'json' ? `${JSON.stringify({ issue: result.number, url: result.html_url, label, repository, next: 'Read task-status for the created issue before assigning work.' })}\n` : renderTaskNew(receipt));
};

function findCreation(repository: string, title: string, digest: string) {
  const rows = execFileSync('gh', ['api', '--paginate', '--jq', '.[]', `repos/${repository}/issues?state=open&per_page=100`], { encoding: 'utf8' });
  const issues = rows.split('\n').filter(line => line.trim()).map(line => JSON.parse(line) as CreatedIssue & { title: string; body: string });
  for (const issue of issues) {
    if (issue.title !== title) continue;
    const receipt = readStoredBodyState(issue.body, issue.html_url)?.requests.find(entry => entry.digest === digest && entry.command?.verb === 'task-new');
    if (receipt) return { issue, receipt };
  }
  return undefined;
}

function recoverCreation({ project, repository, label, body }: ReturnType<typeof prepareCreation>, { issue, receipt }: NonNullable<ReturnType<typeof findCreation>>) {
  if (project.tasks.driver === 'labels' && receipt.command!.finishedAt === null) {
    requireCreationRequirements(issue.number, issue.body, body, taskHeadings(project.githubReadiness!).sections);
  }
  const state = readBodyState(issue.body, issue.html_url)!;
  const command = state.requests.find(entry => entry.id === receipt.id)!;
  ensureCreationLabels(project, repository, label);
  return { state, command };
}

function completeCreation({ project, intent, requestedState, readiness }: ReturnType<typeof prepareCreation>, issue: CreatedIssue,
  { endpoint, preflight, state, command }: { endpoint: string; preflight: CreationSnapshot; state: BodyState; command: BodyState['requests'][number] }, session: string) {
  const publication = nativeTasks.publishTaskNative(project, issue.number, intent, command.id, session);
  const latest = readCreation(endpoint);
  if (project.tasks.driver === 'labels') adoptLabelsPublication(preflight, latest, state, issue.number);
  else if (latest.body !== preflight.body) throw new VerbRefusal(`Issue #${issue.number} body changed during native publication; inspect before retry`);
  state.issue = issue.html_url;
  command.command!.issue = issue.number;
  finishCommand(command, new Date().toISOString(), 0);
  state.updatedAt = command.command!.finishedAt!;
  state.version++;
  const labels = nativeTasks.taskAdmissionLabels(project, issue.number, latest.labels, requestedState, publication.native);
  const completedBody = replaceBodyState(preflight.body, state, readiness.metadataBudgetBytes);
  execFileSync('gh', ['api', '--method', 'PATCH', endpoint, '--input', '-'], { encoding: 'utf8', input: JSON.stringify({ body: completedBody, labels }) });
  const observed = readCreation(endpoint);
  if (observed.body !== completedBody || JSON.stringify(observed.labels.map(label => label.name).sort()) !== JSON.stringify(labels.sort())) throw new VerbRefusal(`Task creation receipt readback mismatch; inspect issue #${issue.number} before retrying task-new`);
}

function requireCreationRequirements(number: number, current: string, original: string, sections: string[]) {
  const conflict = new VerbRefusal(`Issue #${number} body conflicts with the original task-new requirements; inspect the existing issue before retry`);
  let live;
  try { live = requirementsText(current, sections); }
  catch { throw conflict; }
  if (live !== requirementsText(original, sections)) throw conflict;
}

function requireCreationFields(values: Parameters<TaskCommand>[0], positionals: string[]) {
  const allowed = ['config', 'project', 'role', 'session', 'title', 'input-file', 'text', 'parent', 'depends', 'blocks', 'found-in', 'dry-run', 'format', 'state', 'priority', 'type'];
  if (positionals.length !== 1 || Object.keys(values).some(key => !allowed.includes(key)) ||
      !values.config || !values.project || !values.role || !values.session || !values.title || !(values['input-file'] || values.text)) throw new VerbRefusal('task-new requires config, project, trusted role/session, title and input-file; no extra arguments');
}

function prepareCreation(values: Parameters<TaskCommand>[0], positionals: string[]) {
  requireCreationFields(values, positionals);
  const requestedState = creationState(values.state);
  const { config, role, project, readiness } = issueWriter(values, 'task.create');
  const priority = requestedState === 'backlog' && values.priority === undefined ? null : requestedPriority(project.priorities, values.priority ?? '');
  const title = String(values.title).trim();
  if (!title || title.length > maximumTitleLength || Array.from(title).some(character => character.charCodeAt(0) < firstPrintableAscii)) throw new VerbRefusal(`Title must be non-empty, single-line and at most ${maximumTitleLength} characters`);
  const locale = taskHeadings(project.githubReadiness!);
  const repository = readiness.repository;
  const body = creationBody(project, values, repository, locale);
  const { intent, ready } = nativeTasks.prepareTaskNative(project, { ...values, ...(priority === null ? {} : { priority }) });
  const label = admissionLabel(project.policy, requestedState, ready);
  const payload = { title, body, labels: [requestedState === 'backlog' ? project.policy.taskBacklogLabel : project.policy.taskWaitingLabel] };
  return { config, role, project, readiness, title, repository, body, label, payload, intent, requestedState };
}

function creationState(value: string | boolean | undefined) {
  if (value === undefined) throw new VerbRefusal('task-new requires --state auto|backlog (ready aliases auto)');
  return taskState(value === 'ready' ? 'auto' : value);
}

function creationBody(project: Parameters<typeof nativeTasks.publishTaskNative>[0], values: Parameters<TaskCommand>[0], repository: string, locale: { sections: string[] }) {
  const input = taskText((values.text as string | undefined) ?? readFileSync(String(values['input-file']), 'utf8'), locale, project.policy.taskInputBytes, project.ci.localCheck);
  return taskProvenance(repository, input, values['found-in'] as string | undefined, '', taskFieldsDriver(project));
}

function readCreation(endpoint: string): CreationSnapshot {
  return JSON.parse(execFileSync('gh', ['api', endpoint], { encoding: 'utf8' })) as CreationSnapshot;
}

function ensureCreationLabels(project: Parameters<typeof nativeTasks.publishTaskNative>[0], repository: string, label: string) {
  if (project.tasks.driver !== 'labels') return;
  ensureLabel(repository, project.policy.taskWaitingLabel, label);
}
