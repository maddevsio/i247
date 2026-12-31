import { labelsFixture, observeIssueComments, respondToScopedIssueLabels } from '../fixtures/task-fields/labels-fixture.js';
import { graphqlIssue, completePage } from '../fixtures/board-graphql-fixture.js';
import { githubGraphqlInputSchema } from '../fixtures/input/github-request.js';
import { githubRequest } from '../../src/github/request.js';
import { audienceDigest } from '../../src/schedules/schedule-digest.js';
import { sense } from '../../src/sensors/sense.js';
import { coreStore } from '../../src/config/state/core-store.js';
import { finishMutation } from '../../src/publication/github-publication.js';
import { issueResponse } from '../../src/task/github-update-input.js';
import { readinessForIssue } from '../../src/pr/observation.js';
import { updateGithubTask } from '../../src/task/github-update.js';
import { projectTaskStatus } from '../../src/task/status.js';
import { renderBoard } from '../../src/board/render-board.js';
import { projectBoard } from '../../src/board/board.js';
import { resolveLabelConfiguration } from "../../src/config/cooperative-labels.js";
import type { FactoryConfig } from "../../src/config/config.js";
import { runTaskVerb } from "../../src/task/verbs.js";
import { issueInstallation } from "../fixtures/github-update/issue-installation.js";
import { temporaryDirectory } from "../fixtures/temp-directory.js";
import { assignmentProposal } from '../fixtures/task-fields/labels-admission-fixture.js';
import * as graphql from '../../src/github/graphql.js';
import { expect, it, onTestFinished, vi } from 'vitest';
import { taskFieldsDriver } from '../../src/task-fields/driver.js';
import * as githubProcess from '../../src/github/process.js';


it('refuses actual assignment for open labels-backed dependencies and admits after verified closure', () => {
  const f = labelsFixture();
  const issue = f.add(1);
  f.add(2);

  const peer = taskFieldsDriver(f.project).readIssue(f.repository, 2);
  const state = f.read(issue.html_url, issue.body)!;
  state.taskFields = { blockedBy: [peer] };
  f.seed(state, issue.body);
  vi.spyOn(githubProcess, 'githubCore').mockReturnValue(null);
  vi.spyOn(graphql, 'githubGraphqlQuota').mockReturnValue(null);
  const assign = () => assignmentProposal(f.config, 1);
  expect(assign).toThrow('Open native dependencies');
  f.issues.get(2)!.state = 'closed';
  expect(assign()).toMatchObject({ action: 'assign', targetRole: 'implementer', targetSession: 'worker-labels' });
  expect(f.calls.every(call => call.method === 'GET')).toBe(true);
});

it('assigns scoped work using separate stores on one personal labels repository', async () => {
  const f = labelsFixture('fixture-user/warehouse');
  f.project.githubReadiness!.trustedApprovers = undefined;
  const original = structuredClone(f.config);
  const alpha = scopedOwner(f.config, 'alpha:');
  const betaRoot = temporaryDirectory('beta-labels-');
  onTestFinished(betaRoot.remove);
  const beta = scopedOwner({ ...original, root: betaRoot.path }, 'beta:');
  const betaStore = issueInstallation(beta);
  vi.spyOn(githubProcess, 'githubCore').mockReturnValue(null);
  vi.spyOn(graphql, 'githubGraphqlQuota').mockReturnValue(null);

  const first = f.add(11, ['alpha:ready', 'alpha:type:Bug', 'alpha:priority:high', 'customer'], false);
  const second = f.add(12, ['beta:ready', 'beta:type:Task', 'beta:priority:medium'], false);
  const transport = scopedLabelTransport(f);
  const assign = (config: FactoryConfig, issue: number) => runTaskVerb(config, { role: 'coordinator', sessionId: 'coordinator-labels' }, {
    command: 'task-assign', projectId: 'example', issue, targetRole: 'implementer', targetSession: 'worker-labels',
  });
  expect(() => assign(beta, first.number)).toThrow('routing owners alpha:');
  expect(() => assign(alpha, second.number)).toThrow('routing owners beta:');
  expect(f.calls.every(call => call.method === 'GET')).toBe(true);

  expect(projectBoard(alpha, alpha.id).tasks.map(task => task.issue)).toEqual([11]);
  expect(projectBoard(beta, beta.id).tasks.map(task => task.issue)).toEqual([12]);
  const beforeDigest = f.gh.mock.calls.length;
  await verifyScopedDigests(alpha, beta);
  const digestWrites = f.gh.mock.calls.slice(beforeDigest).filter(([program, args, options]) =>
    program === 'gh' && args && githubRequest(args, String(options?.input ?? '')).mutation);
  expect(digestWrites).toEqual([]);
  verifyOrphanedMarker(f, alpha, () => assign(alpha, first.number));
  const settings = { ...alpha.githubReadiness!, installation: alpha, policy: alpha.policy, tasks: alpha.tasks, priorities: alpha.priorities };
  expect(projectTaskStatus(settings, first.number)).toMatchObject({ nativeState: 'open' });
  transport.dropActive = true;
  expect(() => assign(alpha, first.number)).toThrow('routing marker update unverified');
  const retained = f.read(first.html_url, first.body)?.assignment?.id;
  expect(first.labels.map(label => label.name)).not.toContain('alpha:i247-active');
  expect(scopeStatus(alpha).next.action).toContain('Active assignment marker unavailable');
  transport.dropActive = false;
  expect(assign(structuredClone(alpha), first.number).result).toMatchObject({ status: 'recorded' });
  expect(f.read(first.html_url, first.body)?.assignment?.id).toBe(retained);
  expect(f.read(first.html_url, first.body)?.assignment?.active).toBe(true);
  expect(assign(alpha, first.number).result).toMatchObject({ status: 'already assigned' });
  first.labels = first.labels.filter(label => label.name !== 'alpha:i247-active');
  expect(assign(alpha, first.number).result).toMatchObject({ status: 'recorded' });
  expect(f.read(first.html_url, first.body)?.assignment?.id).toBe(retained);
  expect(betaStore.read(first.html_url, first.body)).toBeNull();
  expect(first.labels.map(label => label.name)).toEqual(expect.arrayContaining(['alpha:i247-active', 'alpha:i247-managed', 'customer']));
  expect(f.calls.filter(call => call.method !== 'GET').every(call => !call.endpoint.includes('/issues/12'))).toBe(true);
  const beforeBeta = f.calls.length;
  expect(assign(beta, second.number).result).toMatchObject({ status: 'recorded' });
  expect(betaStore.read(second.html_url, second.body)?.assignment?.active).toBe(true);
  expect(f.read(second.html_url, second.body)).toBeNull();
  expect(f.calls.slice(beforeBeta).filter(call => call.method !== 'GET').every(call => !call.endpoint.includes('/issues/11'))).toBe(true);
  verifyConflictedRelease(f, alpha);
  first.labels = first.labels.filter(label => !label.name.startsWith('alpha:'));
  first.labels.push(...['beta:ready', 'beta:type:Bug', 'beta:priority:high'].map(name => ({ name })));
  expect(assign(structuredClone(beta), 11).result).toMatchObject({ status: 'recorded' });
  expect(betaStore.read(first.html_url, first.body)?.assignment?.workCycle).toBe(1);
  expect(f.read(first.html_url, first.body)?.assignment?.active).toBe(false);
});

function scopedOwner(config: FactoryConfig, prefix: string) {
  const labels = resolveLabelConfiguration({ ...config.policy, labelPrefix: prefix }, config.githubReadiness, config.tasks, config.priorities);
  return Object.assign(config, { policy: labels.policy, githubReadiness: labels.readiness });
}

function scopedLabelTransport(f: ReturnType<typeof labelsFixture>) {
  const control = { dropActive: false };
  observeIssueComments(f, 11);
  const firstComments = f.controls.before;
  observeIssueComments(f, 12);
  const secondComments = f.controls.before;
  f.controls.before = (endpoint, method, input) => {
    const result = firstComments?.(endpoint, method, input) ?? secondComments?.(endpoint, method, input);
    if (result !== undefined) return result;
    return respondToScopedIssueLabels(f, endpoint, method, input, control.dropActive);
  };
  return control;
}


function verifyConflictedRelease(f: ReturnType<typeof labelsFixture>, alpha: FactoryConfig) {
  const issue = f.issues.get(11)!;
  const release = () => runTaskVerb(structuredClone(alpha), { role: 'coordinator', sessionId: 'coordinator-labels' }, {
    command: 'task-release', projectId: 'example', issue: issue.number, targetRole: 'implementer',
  });
  const before = f.read(issue.html_url, issue.body);
  const call = f.calls.length;
  issue.labels.push({ name: 'beta:ready' });
  expect(release).toThrow('routing owners alpha:, beta:');
  expect(f.calls.slice(call).every(request => request.method === 'GET')).toBe(true);
  expect(f.read(issue.html_url, issue.body)).toEqual(before);
  const board = projectBoard(alpha, alpha.id);
  expect(board.routingConflicts).toEqual([{ issue: 11, owners: ['alpha:', 'beta:'] }]);
  expect(renderBoard(board)).toContain('#11 conflicting routing owners: alpha:, beta:');
  expect(issue.labels.map(label => label.name)).toContain('alpha:i247-active');

  issue.labels = issue.labels.filter(label => label.name !== 'beta:ready');
  release();
  expect(issue.labels.map(label => label.name)).not.toContain('alpha:i247-active');
  expect(issue.labels.map(label => label.name)).toEqual(expect.arrayContaining(['alpha:i247-managed', 'customer']));
  expect(f.read(issue.html_url, issue.body)?.assignment?.active).toBe(false);
}


function scopeStatus(alpha: FactoryConfig) {
  return projectBoard(alpha, alpha.id).tasks.find(task => task.issue === 11)!;
}

function verifyOrphanedMarker(f: ReturnType<typeof labelsFixture>, alpha: FactoryConfig, assign: () => unknown) {
  const issue = f.issues.get(11)!;
  issue.labels.push({ name: 'alpha:i247-active' });
  expect(scopeStatus(alpha).facts.admissionBlockers).toEqual(expect.arrayContaining([expect.objectContaining({ reason: 'ownership_unavailable' })]));
  expect(assign).toThrow('Active routing marker has no matching local assignment');
  issue.labels = issue.labels.filter(label => label.name !== 'alpha:i247-active');
}

it('refuses a cooperative board response without a label pagination identity', () => {
  const f = labelsFixture();
  const config = scopedOwner(f.config, 'alpha:');
  f.controls.before = endpoint => endpoint === 'graphql' ? JSON.stringify({ data: { repository: {
    issues: { nodes: [{ number: 11, title: 'Task', body: null, updatedAt: '2026-11-16T08:00:00Z',
      labels: { nodes: [{ name: 'alpha:ready' }], pageInfo: { hasNextPage: true, endCursor: 'later' } } }],
    pageInfo: { hasNextPage: false } },
    pullRequests: { nodes: [], pageInfo: { hasNextPage: false } },
  } } }) : undefined;
  expect(() => projectBoard(config, config.id)).toThrow('Missing identity for scoped board label observation');
});

it('drops a board issue that acquires another owner during label pagination', () => {
  const { f, config, issue } = scopedIssueFixture();
  let labelPages = 0;
  f.controls.before = (endpoint, _method, input) => {
    if (endpoint !== 'graphql') return;
    const { query, variables } = githubGraphqlInputSchema.parse(input);
    if (query.includes('pullRequests')) {
      const node = graphqlIssue(issue);
      const labels = { nodes: node.labels.nodes, pageInfo: { hasNextPage: true, endCursor: 'later' } };
      return JSON.stringify({ data: { repository: {
        issues: { ...completePage, nodes: [{ ...node, labels }] },
        pullRequests: { ...completePage, nodes: [] },
      } } });
    }
    if (!query.includes('node(id:$id)')) return;
    const nodes = ++labelPages === 1 ? [] : [{ name: 'beta:ready' }];
    return JSON.stringify({ data: { node: { id: variables.id, labels: { ...completePage, nodes } } } });
  };
  expect(projectBoard(config, config.id).tasks).toEqual([]);
  expect(labelPages).toBe(2);
});

it('refuses a pull request passed as a scoped issue to the canonical publisher', () => {
  const { f, config, issue } = scopedIssueFixture();
  issue.pull_request = {};
  f.controls.before = (endpoint, method, input) => respondToScopedIssueLabels(f, endpoint, method, input);
  expect(() => updateGithubTask(config, { role: 'coordinator', sessionId: 'coordinator-labels' }, {
    action: 'reconcile', projectId: config.id, issue: issue.number, expectedVersion: 1, requestId: 'scoped-reconcile',
  })).toThrow('Scoped issue operations require a task issue');
  expect(f.calls.every(call => call.method === 'GET')).toBe(true);
});

function scopedIssueFixture() {
  const f = labelsFixture();
  const config = scopedOwner(f.config, 'alpha:');
  return { f, config, issue: f.add(11, ['alpha:ready', 'alpha:type:Task', 'alpha:priority:high']) };
}

it('refuses routing publication when local assignment facts disappear before synchronization', () => {
  const { f, config, issue } = scopedIssueFixture();
  config.githubReadiness!.trustedApprovers = undefined;
  observeIssueComments(f, issue.number);
  const comments = f.controls.before!;
  const route: typeof comments = (endpoint, method, input) => comments(endpoint, method, input) ?? respondToScopedIssueLabels(f, endpoint, method, input);
  f.controls.before = route;
  vi.spyOn(githubProcess, 'githubCore').mockReturnValue(null);
  vi.spyOn(graphql, 'githubGraphqlQuota').mockReturnValue(null);
  const assignment = runTaskVerb(config, { role: 'coordinator', sessionId: 'coordinator-labels' }, {
    command: 'task-assign', projectId: config.id, issue: issue.number, targetRole: 'implementer', targetSession: 'worker-labels',
  });
  const endpoint = `repos/${f.repository}/issues/${issue.number}`;
  f.controls.before = (request, method, input) => {
    if (request === endpoint && method === 'GET') coreStore(config).update((state, save) => {
      if (!state?.issueFacts) return;
      delete state.issueFacts[issue.html_url.toLowerCase()];
      save(state);
    });
    return route(request, method, input);
  };
  const settings = readinessForIssue({ ...config.githubReadiness!, installation: config, policy: config.policy }, issue.number);
  const prior = f.calls.length;
  expect(() => finishMutation(settings, endpoint, assignment.requestId!, false, undefined, true, issueResponse.parse(issue)))
    .toThrow('routing marker update unverified');
  expect(f.calls.slice(prior).every(call => call.method === 'GET')).toBe(true);
});

async function verifyScopedDigests(alpha: FactoryConfig, beta: FactoryConfig) {
  for (const { owner, issue, peer } of [{ owner: alpha, issue: 11, peer: 12 }, { owner: beta, issue: 12, peer: 11 }]) {
    const config = { ...owner, tasks: { ...owner.tasks, maxActive: 1 } };
    const role = 'coordinator';
    const report = await sense(config, config.id, 'flow', role, { inline: true, readOnly: true });
    const digest = audienceDigest(config, role, report, false);
    expect(digest).toContain(`1 ready unassigned (#${issue})`);
    expect(digest).toContain('Check write conflicts before assignment.');
    expect(digest).not.toContain(`#${peer}`);
  }
}
