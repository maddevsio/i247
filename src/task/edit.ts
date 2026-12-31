import { ensureLabel } from '../pr/targeted-labels.js';
import { publishScopedAdmission, requireIssueOwnership } from './cooperative-ownership.js';
import { withGithubApp } from '../github/accounting.js';
import { githubNumberSchema } from '../model/github-number.js';
import { requireGithubIdentity } from '../github/response-identity.js';
import { configCommandFlag } from '../config/source.js';
import { taskFieldsDriver } from '../task-fields/driver.js';
import { requireLabelsPublication } from '../task-fields/labels-write.js';
import { alias as roleAlias } from '../bootstrap/message-alias.js';
import * as nativeTasks from './native.js';
import { taskLabelEqual } from '../config/policy.js';
import { z } from 'zod';
import * as fs from 'node:fs';
import { withIssueWriter } from '../publication/issue-writer.js';
import { newTaskState } from './metadata.js';
import { github, readinessForIssue, verifyBodyWriter } from '../pr/observation.js';
import * as commandLifecycle from '../cli/command-receipt.js';
import * as bodyState from '../publication/github-body.js';
import { requestedPriority as requestedTaskPriority } from '../config/task-priority.js';
import { taskState as parseTaskState } from './state.js';
import { loadConfig as loadFactoryConfig } from '../config/file.js';
import { supersedePublications } from '../publication/state.js';
import * as template from './template.js';
import * as provenance from './provenance.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { authorize } from '../config/authorization.js';
import { requirementsText, retainIssueMarkup, unmanagedIssueText } from '../cli/markdown-source.js';
import * as editStates from './edit-state.js';
import { taskHeadings } from '../config/task-headings.js';
import { issueProtocolState } from '../publication/github-issue-records.js';
import { observedRequirements, requirements as canonicalRequirements } from '../publication/github-requirements.js';
import { saveIssueFacts } from '../publication/installation-issue-state.js';
import { finishGithubCommand } from '../publication/github-command.js';
import { requireReadyWriter } from './intake-approval.js';
import { assertBodyBudget } from '../github/body-budget.js';

/** Edit requirements and admission labels; retain managed evidence bound to its original hash. */
export const runTaskEdit: template.TaskCommand = (values, positionals, write) => {
  const context = editInputs(values, positionals);
  return withIssueWriter(context.settings.repository, context.number, () => editWithinWriter(context, write));
};

type EditValues = Parameters<template.TaskCommand>[0];

function requireEditValues(values: EditValues, positionals: string[]) {
  const allowed = ['config', 'project', 'role', 'session', 'issue', 'input-file', 'text', 'dry-run', 'format', 'state', 'priority', 'type', 'parent', 'depends', 'blocks', 'found-in'];
  if (positionals.length !== 1 || Object.keys(values).some(key => !allowed.includes(key)) ||
      !values.config || !values.project || !values.role || !values.session) throw new VerbRefusal('task-edit requires config, project, trusted role/session and issue; no extra arguments');
}

function editInputs(values: EditValues, positionals: string[]) {
  requireEditValues(values, positionals);
  const requestedState = parseTaskState(values.state);
  const number = issueSelectorSchema.parse(values.issue);
  const config = loadFactoryConfig(String(values.config));
  const actor = { role: String(values.role), sessionId: String(values.session) };
  authorize(config, actor, 'github.update');
  authorize(config, actor, 'task.edit');
  const project = (config.id === String(values.project)) ? config : undefined;
  if (!project?.githubReadiness) throw new VerbRefusal('Project has no configured GitHub repository');
  const priority = values.priority === undefined ? undefined : requestedTaskPriority(project.priorities, values.priority);
  const settings = readinessForIssue({ ...project.githubReadiness, installation: config, tasks: project.tasks, priorities: project.priorities, root: project.root, policy: project.policy }, number);
  return { config, values, requestedState, number, actor, project, priority, settings };
}

const editableIssue = z.object({
  number: githubNumberSchema, body: z.string(), html_url: z.string(),
  labels: z.array(z.object({ name: z.string() })), pull_request: z.never().optional(),
});

function readEditableIssue(endpoint: string, number: number, url: string) {
  const issue = editableIssue.parse(github(endpoint));
  requireGithubIdentity('issue number', issue.number, number);
  requireGithubIdentity('issue URL', issue.html_url, url);
  return issue;
}

function observeEdit(context: ReturnType<typeof editInputs>) {
  const { values, number, settings, project, actor, requestedState } = context;
  requireIssueOwnership(project.policy, settings.repository, number);
  const endpoint = `repos/${settings.repository}/issues/${number}`;
  const readIssue = () => readEditableIssue(endpoint, number, `https://github.com/${settings.repository}/issues/${number}`);
  const original = readIssue();
  const previousState = editStates.requireEditState(project.policy, original.labels, values.state);
  const input = editText(values, () => requirementsText(original.body, settings.taskSections)).replaceAll('\r\n', '\n').trim();
  const state = issueProtocolState(settings, original);
  supersedePublications(settings, state, undefined, original.body);
  bodyState.refusePendingPublication(state, undefined, actor);
  const requirements = editRequirements(context, input, original.body);
  const { intent, ready, changes: nativeChanges } = nativeTasks.prepareTaskNative(project, values, number);
  const label = editStates.admissionLabel(project.policy, requestedState, ready);
  if (original.labels.some(l => taskLabelEqual(l.name, project.policy.taskBacklogLabel)) && requestedState === 'auto') authorize(context.config, actor, 'task.backlog');
  const proposedLabels = [...original.labels.map(l => l.name).filter(name => ![project.policy.taskReadyLabel, project.policy.taskWaitingLabel, project.policy.taskBacklogLabel].some(configured => taskLabelEqual(name, configured))), label];
  const body = values.text || values['input-file'] || values['found-in'] ? retainIssueMarkup(original.body, requirements) : original.body;
  const approvalGuidance = editStates.trustedEditGuidance(project, original, body, requestedState);
  const labels = editStates.withholdUnapprovedReady(proposedLabels, project.policy.taskReadyLabel, approvalGuidance);
  const existingRequirements = observedRequirements(original.body, settings.taskSections)?.snapshot;
  return { ...context, endpoint, readIssue, original, state, existingRequirements, requirements, labels, body, intent, nativeChanges, previousState, approvalGuidance };
}

function editText(values: ReturnType<typeof editInputs>['values'], fallback: () => string): string {
  if (values.text) return String(values.text);
  return values['input-file'] ? fs.readFileSync(String(values['input-file']), 'utf8') : fallback();
}

function editRequirements(context: ReturnType<typeof editInputs>, input: string, body: string) {
  const { project, values, settings } = context;
  const locale = taskHeadings(project.githubReadiness!);
  const validated = template.taskText(input, locale, project.policy.taskInputBytes, project.ci.localCheck);
  const replacing = Boolean(values.text || values['input-file']);
  const previous = (replacing ? replacementContext(body, settings.taskSections) : requirementsText(body, settings.taskSections)).replaceAll('\r\n', '\n').trim();
  const requirements = provenance.taskProvenance(settings.repository, values.text || values['input-file'] ? validated : undefined, values['found-in'] as string | undefined, previous, taskFieldsDriver(project));
  return requirements + '\n';
}

/** A validated replacement can repair unmanaged bodies without task headings. */
function replacementContext(body: string, sections?: string[]) {
  try { return requirementsText(body, sections); }
  catch { return unmanagedIssueText(body); }
}

function prepareEdit(edit: ReturnType<typeof observeEdit>) {
  const { settings, readIssue, original, actor, number, requirements, requestedState, labels, intent, nativeChanges } = edit;
  verifyBodyWriter(settings);
  if (JSON.stringify(readIssue()) !== JSON.stringify(original)) throw new VerbRefusal('Issue changed before edit; read again before retry');
  assertBodyBudget(edit.body);
  const now = new Date().toISOString();
  const state = edit.state ?? newTaskState(original.html_url, requirements, now);
  if (!edit.state) state.requirements = canonicalRequirements(requirements, settings.taskSections);
  const details = { verb: 'task-edit', issue: number, pr: null, head: null, alias: roleAlias(edit.config, actor.role),
    recovery: 'Repeat task-edit with the original requirements and field selectors' };
  const semantic = commandLifecycle.commandReceipt(actor, details, { requirements, native: nativeTasks.taskNativeKey(intent), state: requestedState }, now);
  const normalizedLabels = (names: string[]) => JSON.stringify(names.map(name => name.toLowerCase()).sort());
  const unchanged = nativeChanges.length === 0 && edit.existingRequirements === requirements.trim()
    && normalizedLabels(original.labels.map(l => l.name)) === normalizedLabels(labels);
  const addsReady = labels.some(name => taskLabelEqual(name, edit.project.policy.taskReadyLabel))
    && !original.labels.some(label => taskLabelEqual(label.name, edit.project.policy.taskReadyLabel));
  if (addsReady) {
    if (edit.project.policy.labelPrefix) requireReadyWriter(settings);
    else withGithubApp(null, () => requireReadyWriter(settings));
  }
  const receipt = editReceipt(state, semantic, unchanged);
  if (edit.project.tasks.driver === 'labels') for (const name of labels) ensureLabel(settings.repository, name);
  if (!state.requests.includes(receipt)) {
    const version = edit.state?.version ?? 0;
    state.requests.push(receipt);
    state.version = version + 1;
    state.updatedAt = receipt.command!.startedAt;
    saveIssueFacts(state, version, edit.config);
  }
  return { ...edit, state, receipt, normalizedLabels, addsReady };
}

function editReceipt(state: NonNullable<ReturnType<typeof issueProtocolState>>, semantic: ReturnType<typeof commandLifecycle.commandReceipt>, unchanged: boolean) {
  const pending = state.requests.findLast(entry => entry.command?.verb === 'task-edit' && entry.command.finishedAt === null);
  if (pending && pending.digest !== semantic.digest) throw new VerbRefusal('Task edit is unconfirmed; repeat the original edit before changing the request');
  return pending ?? (unchanged ? state.requests.findLast(entry => entry.digest === semantic.digest) : undefined)
    ?? { ...semantic, id: `${semantic.id}-${state.version}` };
}

function completeEdit(edit: ReturnType<typeof prepareEdit>) {
  const { readIssue, endpoint, original, settings, body, normalizedLabels, receipt } = edit;
  const publication = nativeTasks.publishTaskNative(edit.project, edit.number, edit.intent, receipt.id, edit.actor.sessionId);
  const latest = readIssue();
  if (edit.project.tasks.driver === 'labels') requireLabelsPublication(original, latest, original.body, edit.number, edit.project.policy.labelPrefix);
  else {
    if (latest.body !== original.body || normalizedLabels(latest.labels.map(label => label.name)) !== normalizedLabels(original.labels.map(label => label.name))) {
      throw new VerbRefusal('Issue changed during native edit; inspect before retry');
    }
    if (issueProtocolState(settings, latest)?.version !== edit.state.version) throw new VerbRefusal('Issue facts changed before edit completion; inspect before retry');
  }
  const proposedLabels = nativeTasks.taskAdmissionLabels(edit.project, edit.number, latest.labels, edit.requestedState, publication.native);
  const labels = editStates.withholdUnapprovedReady(proposedLabels, edit.project.policy.taskReadyLabel, edit.approvalGuidance);
  if (edit.project.policy.labelPrefix) {
    requireIssueOwnership(edit.project.policy, settings.repository, edit.number);
    if (latest.body !== body) github(endpoint, { body });
    publishScopedAdmission(edit.project.policy, settings.repository, edit.number, labels);
  } else if (latest.body !== body || normalizedLabels(latest.labels.map(label => label.name)) !== normalizedLabels(labels)) {
    if (edit.addsReady) withGithubApp(null, () => github(endpoint, { body, labels }));
    else github(endpoint, { body, labels });
  }
  const after = readIssue();
  if (after.body !== body || !edit.project.policy.labelPrefix && normalizedLabels(after.labels.map(label => label.name)) !== normalizedLabels(labels)) {
    throw new VerbRefusal('Task edit readback mismatch; inspect before retry');
  }
  finishGithubCommand(settings, receipt.id);
  return { ...edit, body, labels };
}

function editWithinWriter(context: ReturnType<typeof editInputs>, write: (text: string) => void) {
  let edit = observeEdit(context);
  const warning = editStates.backlogWarning(edit.project, edit.original, edit.requestedState);
  if (!context.values['dry-run']) edit = completeEdit(prepareEdit(edit));
  const { state, body, labels, values, number } = edit;
  const result = editStates.editStateResult(edit.previousState, labels, edit.project.policy, edit.approvalGuidance);
  const configFlag = configCommandFlag(String(values.config));
  const next = state?.assignment
    ? `Owner must run i247 task-reconcile${configFlag} --role <owner-role> --session <assigned-thread> --issue ${number}`
    : editStates.editAdmissionNext(result, number);
  write(values.format === 'json' ? `${JSON.stringify({ issue: number, body, labels, native: nativeTasks.taskNativeKey(edit.intent), changes: edit.nativeChanges, state: result, ...(warning ? { warning } : {}), next, dryRun: Boolean(values['dry-run']) })}\n` : `task-edit ${values['dry-run'] ? 'validated (dry run)' : 'updated'} #${number}\nstate: ${result.from} -> ${result.to}: ${result.reason}\n${warning ? `warning: ${warning}\n` : ''}${body}\nnext: ${next}\n`);
}

const issueSelectorSchema = z.coerce.number().int().positive();
