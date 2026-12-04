import { admissionLabel } from './task-edit-state.js';
import { alias as roleAlias } from '../bootstrap/message-alias.js';
import * as nativeTasks from './task-native.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { newTaskState } from './task-metadata.js';
import { requestedPriority } from '../config/task-priority.js';
import { taskState } from './task-state.js';
import { checkTaskBodyHeadroom, readBodyState, readStoredBodyState, replaceBodyState } from '../publication/github-body.js';
import { commandReceipt, finishCommand } from '../cli/command-receipt.js';
import { githubExec as execFileSync } from '../github/github-process.js';
import { readFileSync } from 'node:fs';
import { issueWriter } from '../findings/finding-authority.js';
import { taskProvenance } from './task-provenance.js';
import { renderTaskNew } from '../output/task-new.js';
import { type TaskCommand, taskText } from './task-template.js';
import { taskHeadings } from '../config/task-headings.js';
import { taskLabelEqual } from '../config/policy.js';
import { taskFieldsDriver } from '../task-fields/task-fields-driver.js';
import { adoptLabelsPublication, ensureLabel, requireLabelsPublication } from '../task-fields/labels-write.js';
import { requirementsText } from '../cli/markdown-source.js';
import { withIssueWriter } from '../publication/issue-writer.js';
import type { BodyState } from '../publication/github-body.js';
import { issueProtocolState, issueRecordGeneration, storedIssueRecordState } from '../publication/github-issue-records.js';
import { readinessForIssue, type ReadinessConfig } from '../pr/pr-observation.js';
import { writeIssue } from '../publication/github-body-write.js';

const maximumTitleLength = 256;
const firstPrintableAscii = 32;
type CreatedIssue = { number: number; html_url: string };
type CreationSnapshot = { body: string; labels: { name: string }[]; state?: string };
type CreationReceipt = { endpoint: string; preflight: CreationSnapshot; state: BodyState; command: BodyState['requests'][number] };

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
  const command = commandReceipt({ role, sessionId: String(values.session) }, {
    verb: 'task-new', issue: 0, pr: null, head: null, alias: roleAlias(config, role),
    recovery: `Inspect GitHub for the created issue before explicitly repeating the original task-new request (--input-file ${String(values['input-file'])})`,
  }, { title, body, requestedState, native: nativeTasks.taskNativeKey(intent) }, now);
  const state = newTaskState(`https://github.com/${repository}/issues/0`, body, now);
  state.requests.push(command);
  const found = findCreation(readiness, title, command.digest);
  if (!found) {
    payload.body = replaceBodyState(body, state, readiness.metadataBudgetBytes);
    checkTaskBodyHeadroom(payload.body, state, readiness.metadataBudgetBytes, readiness.taskSections);
    ensureCreationLabels(project, repository, label);
  }
  const result = found?.issue ?? JSON.parse(execFileSync('gh', ['api', '--method', 'POST', `repos/${repository}/issues`, '--input', '-'], { encoding: 'utf8', input: JSON.stringify(payload) })) as CreatedIssue;
  const endpoint = `repos/${repository}/issues/${result.number}`;
  const session = String(values.session);
  const publishedLabel = withIssueWriter(repository, result.number, () => {
    const preflight = readCreation(endpoint);
    if (preflight.body !== (found?.issue.body ?? payload.body)) throw new VerbRefusal(`Issue #${result.number} body changed before receipt completion; inspect before retrying task-new`);
    if (found) return resumeCreation(creation, found, endpoint, preflight, session);
    completeCreation(creation, result, { endpoint, preflight, state, command }, session);
    return label;
  });
  const receipt = { repository, label: publishedLabel, issue: result };
  write(values.format === 'json' ? `${JSON.stringify({ issue: result.number, url: result.html_url, label: publishedLabel, repository, next: 'Read task-status for the created issue before assigning work.' })}\n` : renderTaskNew(receipt));
};

function findCreation(settings: Pick<ReadinessConfig, 'repository' | 'bodyWriter' | 'taskSections'>, title: string, digest: string) {
  // gh applies the filter to each native page before writing to the subprocess pipe.
  const filter = `.[] | select(.title == ${JSON.stringify(title)}) | {number, title, body, html_url}`;
  const rows = execFileSync('gh', ['api', '--paginate', '--jq', filter, `repos/${settings.repository}/issues?state=open&per_page=100`], { encoding: 'utf8' });
  const issues = rows.split('\n').filter(line => line.trim()).map(line => JSON.parse(line) as CreatedIssue & { title: string; body: string });
  for (const issue of issues) {
    if (issue.title !== title) continue;
    const generation = issueRecordGeneration(issue.body);
    const state = generation ? storedIssueRecordState(settings, issue.html_url, generation) : readStoredBodyState(issue.body, issue.html_url);
    const receipt = state?.requests.find(entry => entry.digest === digest && entry.command?.verb === 'task-new');
    if (receipt) return { issue, receipt };
  }
  return undefined;
}

function resumeCreation(creation: ReturnType<typeof prepareCreation>, { issue, receipt }: NonNullable<ReturnType<typeof findCreation>>, endpoint: string, preflight: CreationSnapshot, session: string) {
  const { project, body, repository, label, readiness } = creation;
  if (preflight.state === 'closed') throw new VerbRefusal(`Issue #${issue.number} closed before receipt completion; inspect before retrying task-new`);
  if (receipt.command!.finishedAt !== null) return label;
  if (project.tasks.driver === 'labels' || issueRecordGeneration(preflight.body)) {
    requireCreationRequirements(issue.number, issue.body, body, taskHeadings(project.githubReadiness!).sections);
  }
  const state = issueRecordGeneration(preflight.body) ? issueProtocolState(readiness, issue)! : readBodyState(issue.body, issue.html_url)!;
  const command = state.requests.find(entry => entry.id === receipt.id)!;
  const context = { endpoint, preflight, state, command };
  const edit = state.requests.slice(state.requests.indexOf(command) + 1).findLast(entry => entry.command?.verb === 'task-edit')?.command;
  if (edit) {
    if (edit.issue !== issue.number || edit.exit !== 0 || edit.finishedAt === null) throw new VerbRefusal(`Issue #${issue.number} has an unconfirmed task-edit; finish and inspect it before retrying task-new`);
    return recoverRepairedCreation(creation, issue, context);
  }
  ensureCreationLabels(project, repository, label);
  completeCreation(creation, issue, context, session);
  return label;
}

/** A later, verified task-edit owns the repaired fields. Complete only the original receipt. */
function recoverRepairedCreation(creation: ReturnType<typeof prepareCreation>, issue: CreatedIssue, receipt: CreationReceipt) {
  const { project, body, readiness } = creation;
  const { endpoint, preflight } = receipt;
  requireCreationRequirements(issue.number, preflight.body, body, taskHeadings(project.githubReadiness!).sections);
  const actualLabels = preflight.labels.map(label => label.name);
  const requestedState = actualLabels.some(name => taskLabelEqual(name, project.policy.taskBacklogLabel)) ? 'backlog' : 'auto';
  const labels = nativeTasks.taskAdmissionLabels(project, issue.number, preflight.labels, requestedState);
  if (!sameLabels(actualLabels.map(name => name.toLowerCase()), labels.map(name => name.toLowerCase()))) throw new VerbRefusal(`Issue #${issue.number} admission changed after task-edit; inspect before retrying task-new`);
  const latest = readCreation(endpoint);
  if (latest.state !== preflight.state || latest.body !== preflight.body || !sameLabels(latest.labels.map(label => label.name), actualLabels)) throw new VerbRefusal(`Issue #${issue.number} changed before receipt recovery; inspect before retrying task-new`);
  completeReceipt(readiness, issue, receipt, actualLabels);
  return labels.at(-1)!;
}

function completeCreation({ project, intent, requestedState, readiness }: ReturnType<typeof prepareCreation>, issue: CreatedIssue,
  receipt: CreationReceipt, session: string) {
  const { endpoint, preflight, state, command } = receipt;
  const publication = nativeTasks.publishTaskNative(project, issue.number, intent, command.id, session);
  const latest = readCreation(endpoint);
  if (project.tasks.driver === 'labels') {
    if (issueRecordGeneration(preflight.body)) requireLabelsPublication(preflight, latest, preflight.body, issue.number);
    else adoptLabelsPublication(preflight, latest, state, issue.number);
  }
  else if (latest.body !== preflight.body) throw new VerbRefusal(`Issue #${issue.number} body changed during native publication; inspect before retry`);
  const labels = nativeTasks.taskAdmissionLabels(project, issue.number, latest.labels, requestedState, publication.native);
  completeReceipt(readiness, issue, receipt, labels, labels);
}

function finishCreationReceipt(issue: CreatedIssue, state: BodyState, command: CreationReceipt['command']) {
  state.issue = issue.html_url;
  command.command!.issue = issue.number;
  finishCommand(command, new Date().toISOString(), 0);
  state.updatedAt = command.command!.finishedAt!;
  state.version++;
}

function completeReceipt(readiness: Parameters<typeof readinessForIssue>[0], issue: CreatedIssue, receipt: CreationReceipt, expectedLabels: string[], labels?: string[]) {
  const { endpoint, preflight, state, command } = receipt;
  if (issueRecordGeneration(preflight.body)) {
    if (labels) writeCreationReceipt(endpoint, issue.number, preflight.body, expectedLabels, { labels });
    const observed = { ...issue, body: preflight.body };
    const current = issueProtocolState(readiness, observed)!;
    finishCreationReceipt(issue, current, current.requests.find(entry => entry.id === command.id)!);
    writeIssue(endpoint, observed, current, readinessForIssue(readiness, issue.number));
    return;
  }
  finishCreationReceipt(issue, state, command);
  const body = replaceBodyState(preflight.body, state, readiness.metadataBudgetBytes);
  writeCreationReceipt(endpoint, issue.number, body, expectedLabels, { body, labels });
}

function writeCreationReceipt(endpoint: string, number: number, body: string, expectedLabels: string[], patch: { body?: string; labels?: string[] }) {
  execFileSync('gh', ['api', '--method', 'PATCH', endpoint, '--input', '-'], { encoding: 'utf8', input: JSON.stringify(patch) });
  const observed = readCreation(endpoint);
  if (observed.body !== body || !sameLabels(observed.labels.map(label => label.name), expectedLabels)) throw new VerbRefusal(`Task creation receipt readback mismatch; inspect issue #${number} before retrying task-new`);
}

function sameLabels(before: string[], after: string[]) {
  return JSON.stringify(before.toSorted()) === JSON.stringify(after.toSorted());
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
