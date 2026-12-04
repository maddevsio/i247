import { githubNumberSchema } from '../model/github-number.js';
import { requireGithubIdentity } from '../github/response-identity.js';
import { resolve } from 'node:path';
import { quote } from '../onboarding/process.js';
import { configCommandFlag } from '../config/config-source.js';
import { taskFieldsDriver } from '../task-fields/task-fields-driver.js';
import { adoptLabelsPublication, ensureLabel } from '../task-fields/labels-write.js';
import { alias as roleAlias } from '../bootstrap/message-alias.js';
import * as nativeTasks from './task-native.js';
import { taskLabelEqual } from '../config/policy.js';
import { z } from 'zod';
import * as fs from 'node:fs';
import { historyProtection } from '../runtime/history-protection.js';
import { withIssueWriter } from '../publication/issue-writer.js';
import { newTaskState } from './task-metadata.js';
import { github, readinessForIssue, verifyBodyWriter } from '../pr/pr-observation.js';
import * as commandLifecycle from '../cli/command-receipt.js';
import * as bodyState from '../publication/github-body.js';
import { requestedPriority as requestedTaskPriority } from '../config/task-priority.js';
import { taskState as parseTaskState } from './task-state.js';
import { loadConfig as loadFactoryConfig } from '../config/config-file.js';
import { supersedePublications } from '../publication/publication-state.js';
import * as template from './task-template.js';
import * as provenance from './task-provenance.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { authorize } from '../config/authorization.js';
import { managedSection, requirementsText, unmanagedIssueText } from '../cli/markdown-source.js';
import * as editStates from './task-edit-state.js';
import { taskHeadings } from '../config/task-headings.js';
import { taskMetadataText } from '../model/task-metadata-text.js';
import { issueProtocolState, issueRecordAnchor, issueRecordGeneration } from '../publication/github-issue-records.js';
import { observedRequirements } from '../publication/github-requirements.js';
import { writeIssue } from '../publication/github-body-write.js';
import { finishGithubCommand } from '../publication/github-command.js';
import { assertBodyBudget, githubBodyByteLimit } from '../github/body-budget.js';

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
  const settings = readinessForIssue({ ...project.githubReadiness, tasks: project.tasks, priorities: project.priorities, root: project.root, policy: project.policy }, number);
  const recovery = editRecovery(values);
  return { config, values, requestedState, number, actor, project, priority, settings, recovery };
}

function editRecovery(values: EditValues) {
  const args = ['role', 'session', 'issue', 'input-file', 'text', 'state', 'priority', 'type', 'parent', 'depends', 'blocks', 'found-in']
    .filter(key => values[key] !== undefined)
    .map(key => {
      const value = String(values[key]);
      return `--${key} ${quote(key === 'input-file' ? resolve(value) : value)}`;
    });
  const recovery = `i247 task-edit${configCommandFlag(String(values.config))} ${args.join(' ')}`;
  if (!taskMetadataText.safeParse(recovery).success) {
    throw new VerbRefusal('Task edit recovery command exceeds the metadata limit. Use --input-file for long requirements.');
  }
  return recovery;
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
  const endpoint = `repos/${settings.repository}/issues/${number}`;
  const readIssue = () => readEditableIssue(endpoint, number, `https://github.com/${settings.repository}/issues/${number}`);
  const original = readIssue();
  const previousState = editStates.requireEditState(project.policy, original.labels, values.state);
  const input = editText(values, () => requirementsText(original.body, settings.taskSections)).replaceAll('\r\n', '\n').trim();
  const state = issueProtocolState(settings, original);
  supersedePublications(settings, state, undefined, original.body);
  bodyState.refusePendingPublication(state, undefined, actor);
  const source = original.body;
  const sections = [[bodyState.metadataStart, bodyState.metadataEnd], ['<!-- project-24-7:execution:start -->', '<!-- project-24-7:execution:end -->']]
    .flatMap(([start, end]) => {
      const section = managedSection(source, start, end);
      return section ? [section] : [];
    }).sort((a, b) => a.start - b.start);
  const [first, second] = sections;
  if (first && second && first.end > second.start) throw new VerbRefusal('Overlapping managed sections');
  const requirements = editRequirements(context, input, original.body);
  const { intent, ready, changes: nativeChanges } = nativeTasks.prepareTaskNative(project, values, number);
  const label = editStates.admissionLabel(project.policy, requestedState, ready);
  if (original.labels.some(l => taskLabelEqual(l.name, project.policy.taskBacklogLabel)) && requestedState === 'auto') authorize(context.config, actor, 'task.backlog');
  const labels = [...original.labels.map(l => l.name).filter(name => ![project.policy.taskReadyLabel, project.policy.taskWaitingLabel, project.policy.taskBacklogLabel].some(configured => taskLabelEqual(name, configured))), label];
  const generation = issueRecordGeneration(source);
  const body = generation ? `${issueRecordAnchor(generation)}\n${requirements}`
    : sections.map(section => source.slice(section.start, section.end)).join('\n\n') + '\n\n' + requirements;
  const recovery = generation ? 'Retry task-edit with the original task requirements and field selectors' : context.recovery;
  const storedSource = state ? source : body;
  const existingRequirements = observedRequirements(storedSource, settings.taskSections)?.snapshot;
  return { ...context, endpoint, readIssue, original, state, source: storedSource, existingRequirements, requirements, labels, body, intent, nativeChanges, previousState, generation, recovery };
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
  const { settings, readIssue, endpoint, original, source, actor, number, requirements, priority, requestedState, labels, intent, nativeChanges, recovery } = edit;
  let { state, body } = edit;
  verifyBodyWriter(settings);
  if (JSON.stringify(readIssue()) !== JSON.stringify(original)) throw new VerbRefusal('Issue changed before edit; read again before retry');
  const now = new Date().toISOString();
  state ??= newTaskState(original.html_url, requirementsText(source, settings.taskSections), now);
  const protection = historyProtection(settings, state);
  const details = { verb: 'task-edit', issue: number, pr: null, head: null, alias: roleAlias(edit.config, actor.role), recovery };
  const semantic = commandLifecycle.commandReceipt(actor, details, { requirements, ...(priority === undefined ? {} : { priority }), native: nativeTasks.taskNativeKey(intent) }, now);
  const legacyId = previousEditId(actor, details, requirements, intent, now);
  const proposed = commandLifecycle.commandReceipt(actor, details, { requirements, ...(priority === undefined ? {} : { priority }), native: nativeTasks.taskNativeKey(intent), state: requestedState, version: state.version }, now);
  proposed.operation = JSON.stringify({ edit: semantic.digest, ...(requestedState === 'backlog' ? { state: requestedState } : {}) });
  const normalizedLabels = (names: string[]) => JSON.stringify(names.map(name => name.toLowerCase()).sort());
  const unchanged = nativeChanges.length === 0 && edit.existingRequirements === requirements.trim()
    && normalizedLabels(original.labels.map(l => l.name)) === normalizedLabels(labels);
  const receipt = state.requests.findLast(entry => (entry.operation === proposed.operation || ([semantic.id, legacyId].includes(entry.id) && requestedState === 'auto'))
    && (entry.command!.finishedAt === null || unchanged)) ?? proposed;
  if (edit.generation) return prepareCommentEdit(edit, state, receipt, receipt === proposed, normalizedLabels);
  if (receipt === proposed) {
    state.requests.push(receipt);
    state.version++;
    state.updatedAt = receipt.command!.startedAt;
    bodyState.checkTaskBodyHeadroom(body, state, settings.metadataBudgetBytes, settings.taskSections, protection);
  }
  // Budget the requested requirements and receipt before persisting any start.
  body = bodyState.replaceBodyState(body, state, settings.metadataBudgetBytes, undefined, protection);
  if (edit.project.tasks.driver === 'labels') for (const name of labels) ensureLabel(settings.repository, name);
  if (receipt === proposed) {
    const started = bodyState.replaceBodyState(source, state, settings.metadataBudgetBytes, undefined, protection);
    github(endpoint, { body: started });
    if (readIssue().body !== started) throw new VerbRefusal('Task edit start readback mismatch; inspect before retry');
  }
  return { ...edit, state, body, protection, receipt, normalizedLabels };
}

function previousEditId(actor: Parameters<typeof commandLifecycle.commandReceipt>[0], details: Parameters<typeof commandLifecycle.commandReceipt>[1], requirements: string, intent: ReturnType<typeof observeEdit>['intent'], now: string) {
  if (Object.values(nativeTasks.taskNativeKey(intent)).every(value => value === undefined)) {
    return commandLifecycle.commandReceipt(actor, details, { requirements }, now).id;
  }
  return undefined;
}

function prepareCommentEdit(edit: ReturnType<typeof observeEdit>, state: NonNullable<ReturnType<typeof issueProtocolState>>, receipt: ReturnType<typeof commandLifecycle.commandReceipt>, created: boolean, normalizedLabels: (labels: string[]) => string) {
  const { original, body, settings, endpoint, labels } = edit;
  assertBodyBudget(body, githubBodyByteLimit);
  if (edit.project.tasks.driver === 'labels') for (const name of labels) ensureLabel(settings.repository, name);
  if (created) {
    state.requests.push(receipt);
    state.version++;
    state.updatedAt = receipt.command!.startedAt;
    writeIssue(endpoint, original, state, settings);
  }
  return { ...edit, state, body, protection: historyProtection(settings, state), receipt, normalizedLabels };
}

function completeEdit(edit: ReturnType<typeof prepareEdit>) {
  if (edit.generation) return completeCommentEdit(edit);
  const { readIssue, endpoint, source, state, settings, protection, original, normalizedLabels, receipt } = edit;
  let { body } = edit;
  const latest = readIssue();
  if (latest.body !== bodyState.replaceBodyState(source, state, settings.metadataBudgetBytes, undefined, protection) || JSON.stringify(latest.labels) !== JSON.stringify(original.labels)) throw new VerbRefusal('Issue changed before edit completion; inspect before retry');
  const publication = nativeTasks.publishTaskNative(edit.project, edit.number, edit.intent, receipt.id, edit.actor.sessionId);
  const refreshed = readIssue();
  if (edit.project.tasks.driver === 'labels') adoptLabelsPublication(latest, refreshed, state, edit.number);
  const labels = nativeTasks.taskAdmissionLabels(edit.project, edit.number, refreshed.labels, edit.requestedState, publication.native);
  if (edit.project.tasks.driver !== 'labels' && (refreshed.body !== latest.body || JSON.stringify(refreshed.labels) !== JSON.stringify(latest.labels))) throw new VerbRefusal('Issue changed during native edit; inspect before retry');
  body = bodyState.replaceBodyState(body, state, settings.metadataBudgetBytes, undefined, protection);
  github(endpoint, { body, labels });
  const after = readIssue();
  if (after.body !== body || normalizedLabels(after.labels.map(l => l.name)) !== normalizedLabels(labels)) throw new VerbRefusal('Task edit readback mismatch; inspect before retry');
  if (receipt.command!.finishedAt === null) {
    commandLifecycle.finishCommand(receipt, new Date().toISOString(), 0);
    state.version++;
    state.updatedAt = receipt.command!.finishedAt!;
    body = bodyState.replaceBodyState(body, state, settings.metadataBudgetBytes, undefined, protection);
    github(endpoint, { body, labels });
    if (readIssue().body !== body) throw new VerbRefusal('Task edit completion readback mismatch; inspect before retry');
  }
  return { ...edit, body, labels };
}

function completeCommentEdit(edit: ReturnType<typeof prepareEdit>) {
  const { readIssue, endpoint, original, settings, body, normalizedLabels, receipt } = edit;
  const publication = nativeTasks.publishTaskNative(edit.project, edit.number, edit.intent, receipt.id, edit.actor.sessionId);
  const latest = readIssue();
  if (latest.body !== original.body) throw new VerbRefusal('Issue changed during native edit; inspect before retry');
  const labels = nativeTasks.taskAdmissionLabels(edit.project, edit.number, latest.labels, edit.requestedState, publication.native);
  github(endpoint, { body, labels });
  const after = readIssue();
  if (after.body !== body || normalizedLabels(after.labels.map(label => label.name)) !== normalizedLabels(labels)) {
    throw new VerbRefusal('Task edit readback mismatch; inspect before retry');
  }
  finishGithubCommand(settings, receipt.id);
  return { ...edit, body, labels };
}

function editWithinWriter(context: ReturnType<typeof editInputs>, write: (text: string) => void) {
  let edit = observeEdit(context);
  if (!context.values['dry-run']) edit = completeEdit(prepareEdit(edit));
  const { state, body, labels, values, number } = edit;
  const result = editStates.editStateResult(edit.previousState, labels, edit.project.policy);
  const next = state?.assignment ? `Owner must run i247 task-reconcile${configCommandFlag(String(values.config))} --role <owner-role> --session <assigned-thread> --issue ${number}` : `Coordinator may assign task #${number}`;
  write(values.format === 'json' ? `${JSON.stringify({ issue: number, body, labels, native: nativeTasks.taskNativeKey(edit.intent), changes: edit.nativeChanges, state: result, next, dryRun: Boolean(values['dry-run']) })}\n` : `task-edit ${values['dry-run'] ? 'validated (dry run)' : 'updated'} #${number}\nstate: ${result.from} -> ${result.to}: ${result.reason}\n${body}\nnext: ${next}\n`);
}

const issueSelectorSchema = z.coerce.number().int().positive();
