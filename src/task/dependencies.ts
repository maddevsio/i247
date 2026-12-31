import { ensureLabel } from '../pr/targeted-labels.js';
import { publishScopedAdmission, requireIssueOwnership } from './cooperative-ownership.js';
import { withIssueWriter } from '../publication/issue-writer.js';
import { withGithubApp } from '../github/accounting.js';
import { intakeStatus, requireIntakeApproval, requireReadyWriter } from './intake-approval.js';
import { issueProtocolState } from '../publication/github-issue-records.js';
import { requireGithubIdentity } from '../github/response-identity.js';
import { githubNumberSchema } from '../model/github-number.js';
import { taskFieldsDriver } from '../task-fields/driver.js';
import { defaultPolicy, taskLabelEqual } from '../config/policy.js';
import { retirePublications, supersedePublications } from '../publication/state.js';
import { refusePendingPublication } from '../publication/github-body.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { githubExec as execFileSync } from '../github/process.js';
import { z } from 'zod';
import { github, type ReadinessConfig } from '../pr/observation.js';

const issueSchema = z.object({ number: githubNumberSchema, body: z.string().nullable().transform(body => body ?? ''), state: z.enum(['open', 'closed']), labels: z.array(z.object({ name: z.string() })) });

function observeIssue(repository: string, number: number) {
  const issue = issueSchema.parse(github(`repos/${repository}/issues/${number}`));
  requireGithubIdentity('issue number', issue.number, number);
  return issue;
}

/** Label intent is persisted as ready before waiting is removed; explicit retries read native facts. */
export function readyTask(settings: ReadinessConfig, number: number) {
  return withIssueWriter(settings.repository, number, () => settings.policy?.labelPrefix
    ? publishReady(settings, number) : withGithubApp(null, () => publishReady(settings, number)));
}

function publishReady(settings: ReadinessConfig, number: number) {
  const policy = settings.policy ?? defaultPolicy;
  const endpoint = `repos/${settings.repository}/issues/${number}`;
  const observe = () => observeIssue(settings.repository, number);
  const ownedLabels = requireIssueOwnership(policy, settings.repository, number);
  const snapshot = observe();
  const issue = { ...snapshot, labels: ownedLabels ?? snapshot.labels };
  if (issue.labels.some(l => taskLabelEqual(l.name, policy.taskBacklogLabel))) throw new VerbRefusal('Only supervisor may leave backlog with task-edit --state auto');
  const metadata = issueProtocolState(settings, { ...issue, html_url: `https://github.com/${settings.repository}/issues/${number}` });
  supersedePublications(settings, metadata, undefined, issue.body);
  refusePendingPublication(metadata);
  if (issue.state !== 'open') throw new VerbRefusal('Only open tasks may become ready');
  const dependencies = taskFieldsDriver(settings).requireDependencies(taskFieldsDriver(settings).readIssue(settings.repository, number));
  requireReadyWriter(settings);
  const retired = retirePublications(settings, number, true);
  if (ownedLabels) publishScopedAdmission(policy, settings.repository, number, ownedLabels.map(label => label.name));
  const changed = applyReady(settings, issue, endpoint, observe);
  return { issue: number, dependencies, changed: retired || changed };
}

function applyReady(settings: ReadinessConfig, issue: z.infer<typeof issueSchema>, endpoint: string, observe: () => z.infer<typeof issueSchema>) {
  const policy = settings.policy ?? defaultPolicy;
  const number = issue.number;
  const hadReady = issue.labels.some(label => taskLabelEqual(label.name, policy.taskReadyLabel));
  const stale = hadReady && Boolean(settings.trustedApprovers && !intakeStatus(settings, { number, body: issue.body }, policy.taskReadyLabel, true).approved);
  const labels = issue.labels.map(label => label.name);
  const mutate = (args: string[]) => execFileSync('gh', ['api', ...args], { encoding: 'utf8', timeout: 30000, stdio: ['ignore', 'pipe', 'pipe'] });
  if (settings.tasks?.driver === 'labels') ensureLabel(settings.repository, policy.taskReadyLabel);
  if (stale) mutate([`${endpoint}/labels/${encodeURIComponent(policy.taskReadyLabel)}`, '--method', 'DELETE']);
  if (!hadReady || stale) mutate([`${endpoint}/labels`, '--method', 'POST', '-f', `labels[]=${policy.taskReadyLabel}`]);
  if (!observe().labels.some(label => taskLabelEqual(label.name, policy.taskReadyLabel))) throw new Error('Ready label readback failed; retry task-ready');
  if (labels.some(name => taskLabelEqual(name, policy.taskWaitingLabel))) mutate([`${endpoint}/labels/${encodeURIComponent(policy.taskWaitingLabel)}`, '--method', 'DELETE']);
  verifyReady(settings, observe(), policy);
  return stale || readinessLabelsChanged(labels, policy);
}

function verifyReady(settings: ReadinessConfig, after: z.infer<typeof issueSchema>, policy: typeof defaultPolicy) {
  if (after.state !== 'open' || !after.labels.some(label => taskLabelEqual(label.name, policy.taskReadyLabel)) || after.labels.some(label => taskLabelEqual(label.name, policy.taskWaitingLabel))) throw new Error('Ready transition readback failed; retry task-ready');
  if (settings.trustedApprovers) requireIntakeApproval(settings, { number: after.number, body: after.body }, policy.taskReadyLabel);
}

const promotionError = (error: unknown) => error instanceof Error ? error.message : String(error);

/** Recompute only waiting open dependents of the verified closed issue. */
export function readyDependents(settings: ReadinessConfig) {
  const policy = settings.policy ?? defaultPolicy;
  let issues: z.infer<typeof issueSchema>[];
  try {
    const native = taskFieldsDriver(settings).readIssue(settings.repository, settings.issue);
    const dependents = native.blocking.nodes.filter(issue => issue.state === 'OPEN' && taskFieldsDriver(settings).inRepository(settings.repository, issue));
    issues = dependents.map(issue => observeIssue(settings.repository, issue.number));
  } catch (error) {
    return { promoted: [], deferred: [], discoveryError: promotionError(error) };
  }
  const promoted: number[] = [];
  const deferred: { issue: number; reason: string }[] = [];
  for (const issue of issues.filter(issue => issue.state === 'open' && !issue.labels.some(label => taskLabelEqual(label.name, policy.taskBacklogLabel)) && issue.labels.some(label => taskLabelEqual(label.name, policy.taskWaitingLabel)))) {
    try {
      if (taskFieldsDriver(settings).dependencies(taskFieldsDriver(settings).readIssue(settings.repository, issue.number)).items.every(item => item.satisfied)) promoted.push(readyTask(settings, issue.number).issue);
    } catch (error) {
      const reason = promotionError(error);
      const pending = /^Publication pending: requestId=([^;]+)/.exec(reason);
      deferred.push({ issue: issue.number, reason: pending ? `pending ${pending[1]}` : reason });
    }
  }
  return { promoted, deferred, discoveryError: null };
}

function readinessLabelsChanged(labels: string[], policy: { taskReadyLabel: string; taskWaitingLabel: string }) {
  return !labels.some(name => taskLabelEqual(name, policy.taskReadyLabel)) || labels.some(name => taskLabelEqual(name, policy.taskWaitingLabel));
}
