import { ensureLabel } from '../pr/targeted-labels.js';
import { publishScopedAdmission, requireIssueOwnership } from './cooperative-ownership.js';
import { appLogin, withGithubApp } from '../github/accounting.js';
import { requireIntakeApproval, requireReadyWriter } from './intake-approval.js';
import { admissionLabel } from './edit-state.js';
import { alias as roleAlias } from '../bootstrap/message-alias.js';
import * as nativeTasks from './native.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { newTaskState } from './metadata.js';
import { requestedPriority } from '../config/task-priority.js';
import { taskState } from './state.js';
import { commandReceipt, finishCommand, requireSameGithubWriter } from '../cli/command-receipt.js';
import { githubExec as execFileSync } from '../github/process.js';
import { readFileSync } from 'node:fs';
import { issueWriter } from '../findings/finding-authority.js';
import { taskProvenance } from './provenance.js';
import { renderTaskNew } from '../output/task-new.js';
import { type TaskCommand, taskText } from './template.js';
import { taskHeadings } from '../config/task-headings.js';
import { taskFieldsDriver } from '../task-fields/driver.js';
import { requireLabelsPublication } from '../task-fields/labels-write.js';
import { observedRequirements, requirements } from '../publication/github-requirements.js';
import { withIssueWriter } from '../publication/issue-writer.js';
import { issueProtocolState } from '../publication/github-issue-records.js';
import { readinessForIssue } from '../pr/observation.js';
import { issueCreation, saveIssueCreation, saveIssueFacts } from '../publication/installation-issue-state.js';
import { assertBodyBudget } from '../github/body-budget.js';
import { taskLabelEqual } from '../config/policy.js';
import type { FactoryConfig } from '../config/config.js';

const maximumTitleLength = 256;
const firstPrintableAscii = 32;
type CreatedIssue = { number: number; html_url: string };
type CreationSnapshot = { body: string; labels: { name: string }[]; state?: string; user?: { login: string } };

/** Validate the entire request and referenced issues before the single creation write. Never retry an uncertain POST automatically. */
export const runTaskNew: TaskCommand = (values, positionals, write) => {
  const creation = prepareCreation(values, positionals);
  const { config, role, project, title, repository, body, label, payload, intent, requestedState } = creation;
  if (values['dry-run']) {
    const preview = { dryRun: true, repository, language: project.language, native: nativeTasks.taskNativeKey(intent), ...payload, labels: [label] };
    write(values.format === 'json' ? `${JSON.stringify({ dryRun: true, label, repository, body, native: nativeTasks.taskNativeKey(intent), next: 'Inspect the body below; run without --dry-run to create the issue.' })}\n` : renderTaskNew(preview));
    return;
  }
  const command = commandReceipt({ role, sessionId: String(values.session) }, {
    verb: 'task-new', issue: 0, pr: null, head: null, alias: roleAlias(config, role),
    recovery: 'Inspect the original task-new action and reobserve the GitHub issue before an explicit retry',
  }, { title, body, requestedState, native: nativeTasks.taskNativeKey(intent) }, new Date().toISOString());
  if (values.state === 'ready' || creation.admitsReady) {
    if (project.policy.labelPrefix) requireReadyWriter(creation.readiness);
    else withGithubApp(null, () => requireReadyWriter(creation.readiness));
  }
  const result = createIssue(creation, command);
  const publishedLabel = withIssueWriter(repository, result.number, () => {
    requireIssueOwnership(project.policy, repository, result.number);
    return completeCreation(creation, result, command, String(values.session));
  });
  const receipt = { repository, label: publishedLabel, issue: result };
  write(values.format === 'json' ? `${JSON.stringify({ issue: result.number, url: result.html_url, label: publishedLabel, repository, next: 'Read task-status for the created issue before assigning work.' })}\n` : renderTaskNew(receipt));
};

function createIssue({ payload, repository, project, label }: ReturnType<typeof prepareCreation>, command: ReturnType<typeof commandReceipt>): CreatedIssue {
  const attempt = issueCreation(project, command.id);
  if (attempt?.issue) return { number: attempt.issue, html_url: `https://github.com/${repository}/issues/${attempt.issue}` };
  if (attempt) throw new VerbRefusal('Issue create outcome unknown. Inspect GitHub for the original request; a title or matching body cannot identify it. No duplicate POST attempted.');
  assertBodyBudget(payload.body);
  ensureCreationLabels(project, repository, label);
  saveIssueCreation(project, command.id, null);
  const created = JSON.parse(execFileSync('gh', ['api', '--method', 'POST', `repos/${repository}/issues`, '--input', '-'],
    { encoding: 'utf8', input: JSON.stringify(payload) })) as CreatedIssue;
  if (!Number.isSafeInteger(created.number) || created.number < 1 || created.html_url !== `https://github.com/${repository}/issues/${created.number}`) {
    throw new VerbRefusal('GitHub returned an unverified issue identity; inspect the original task-new action');
  }
  saveIssueCreation(project, command.id, created.number);
  return created;
}

function completeCreation(creation: ReturnType<typeof prepareCreation>, issue: CreatedIssue, command: ReturnType<typeof commandReceipt>, session: string) {
  const { project, intent, requestedState, readiness, repository, body, label } = creation;
  const settings = readinessForIssue({ ...readiness, installation: project }, issue.number);
  const endpoint = `repos/${repository}/issues/${issue.number}`;
  const preflight = readCreation(endpoint);
  const before = issueProtocolState(settings, { ...issue, body: preflight.body });
  if (before) {
    const receipt = before.requests.find(receipt => receipt.id === command.id && receipt.command?.verb === 'task-new');
    requireSameGithubWriter(receipt);
    const started = receipt?.command;
    if (!started) throw new VerbRefusal(`Issue #${issue.number} has no matching creation receipt; inspect before retrying task-new`);
    const recovered = recoverCreation(project, before, command.id, started, { endpoint, number: issue.number, preflight, label });
    if (recovered) return recovered;
  }
  requireCreationWriter(preflight);
  const intended = requirements(body, settings.taskSections);
  if (preflight.state === 'closed' || observedRequirements(preflight.body, settings.taskSections)?.hash !== intended.hash) {
    throw new VerbRefusal(`Issue #${issue.number} changed before creation receipt completion; inspect before retrying task-new`);
  }
  if (!before) {
    const state = newTaskState(issue.html_url, body, command.command!.startedAt);
    state.requirements = intended;
    command.command!.issue = issue.number;
    state.requests.push(command);
    saveIssueFacts(state, 0, project);
  }
  const publication = nativeTasks.publishTaskNative(project, issue.number, intent, command.id, session);
  const latest = readCreation(endpoint);
  if (project.tasks.driver === 'labels') requireLabelsPublication(preflight, latest, preflight.body, issue.number, project.policy.labelPrefix);
  else if (latest.body !== preflight.body) throw new VerbRefusal(`Issue #${issue.number} body changed during native publication; inspect before retry`);
  const labels = nativeTasks.taskAdmissionLabels(project, issue.number, latest.labels, requestedState, publication.native);
  publishCreationLabels(creation, settings, issue.number, latest, labels);
  finishCreationReceipt(project, issueProtocolState(settings, { ...issue, body: latest.body })!, command.id);
  return label;
}

function requireCreationWriter(preflight: CreationSnapshot) {
  const creator = preflight.user?.login;
  const bot = appLogin();
  if (bot ? creator !== bot : creator?.endsWith('[bot]')) {
    throw new VerbRefusal('Publication pending: different GitHub identity owns the created issue; restore the original credentials');
  }
}

function publishCreationLabels(creation: ReturnType<typeof prepareCreation>, settings: ReturnType<typeof readinessForIssue>, number: number, latest: CreationSnapshot, labels: string[]) {
  const { repository, project } = creation;
  if (project.policy.labelPrefix) {
    const ready = labels.some(name => taskLabelEqual(name, project.policy.taskReadyLabel));
    if (ready) requireReadyWriter(settings);
    publishScopedAdmission(project.policy, repository, number, labels);
    if (ready && settings.trustedApprovers) requireIntakeApproval(settings, { number, body: latest.body }, project.policy.taskReadyLabel);
    return;
  }
  const endpoint = `repos/${repository}/issues/${number}`;
  const publishLabels = () => {
    if (!sameLabels(labels, latest.labels.map(item => item.name))) writeCreationLabels(endpoint, number, latest.body, labels);
  };
  if (labels.some(name => taskLabelEqual(name, project.policy.taskReadyLabel))) {
    withGithubApp(null, () => {
      requireReadyWriter(settings);
      publishLabels();
      if (settings.trustedApprovers) requireIntakeApproval(settings, { number: number, body: latest.body }, project.policy.taskReadyLabel);
    });
  } else publishLabels();
}

function recoverCreation(project: FactoryConfig, state: NonNullable<ReturnType<typeof issueProtocolState>>, requestId: string, started: NonNullable<ReturnType<typeof commandReceipt>['command']>, observation: {
  endpoint: string; number: number; preflight: CreationSnapshot; label: string;
}) {
  const edit = state.requests.findLast(entry => entry.command?.verb === 'task-edit' && entry.command.startedAt >= started.startedAt)?.command;
  if (edit?.finishedAt === null) throw new VerbRefusal(`Issue #${observation.number} has an unconfirmed task-edit; finish that command before retrying task-new`);
  if (edit?.exit !== 0) return started.finishedAt ? observation.label : undefined;
  const label = recoverEditedCreation(observation.endpoint, observation.number, observation.preflight, project.policy);
  if (!started.finishedAt) finishCreationReceipt(project, state, requestId);
  return label;
}

function recoverEditedCreation(endpoint: string, number: number, before: CreationSnapshot, policy: FactoryConfig['policy']) {
  if (before.state === 'closed') throw new VerbRefusal(`Issue #${number} closed before receipt recovery`);
  const labels = before.labels.map(item => item.name);
  const admission = [policy.taskBacklogLabel, policy.taskWaitingLabel, policy.taskReadyLabel].filter(name => labels.some(label => taskLabelEqual(label, name)));
  if (admission.length !== 1) throw new VerbRefusal(`Issue #${number} admission changed before receipt recovery`);
  const observed = readCreation(endpoint);
  if (observed.state !== before.state || observed.body !== before.body || !sameLabels(labels, observed.labels.map(item => item.name))) {
    throw new VerbRefusal(`Issue #${number} changed before receipt recovery`);
  }
  return admission[0];
}

function finishCreationReceipt(project: FactoryConfig, state: NonNullable<ReturnType<typeof issueProtocolState>>, requestId: string) {
  const now = new Date().toISOString();
  finishCommand(state.requests.find(entry => entry.id === requestId)!, now, 0);
  state.updatedAt = now;
  const version = state.version++;
  saveIssueFacts(state, version, project);
}

function writeCreationLabels(endpoint: string, number: number, body: string, labels: string[]) {
  execFileSync('gh', ['api', '--method', 'PATCH', endpoint, '--input', '-'], { encoding: 'utf8', input: JSON.stringify({ labels }) });
  const observed = readCreation(endpoint);
  if (observed.body !== body || !sameLabels(observed.labels.map(label => label.name), labels)) throw new VerbRefusal(`Task creation receipt readback mismatch; inspect issue #${number} before retrying task-new`);
}

function sameLabels(before: string[], after: string[]) {
  return JSON.stringify(before.toSorted()) === JSON.stringify(after.toSorted());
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
  return { config, role, project, readiness, title, repository, body, label, payload, intent, requestedState, admitsReady: taskLabelEqual(label, project.policy.taskReadyLabel) };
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
  const ensure = () => ensureLabel(repository, project.policy.taskWaitingLabel, label);
  if (!project.policy.labelPrefix && taskLabelEqual(label, project.policy.taskReadyLabel)) withGithubApp(null, ensure);
  else ensure();
}
