import { ciSnapshot } from '../../../src/ci/ci.js';
import { githubRequest } from '../../../src/github/request.js';
import { refreshPullList } from './scoped-pr-association.js';
import { readTrackedConfig } from '../../../src/config/tracked-config.js';
import { expect } from "vitest";
import { retainFixturePr } from "./scoped-pr-association.js";
import { readIssueFacts, saveIssueFacts } from "../../../src/publication/installation-issue-state.js";
import { runTaskVerb } from "../../../src/task/verbs.js";
import { wireMergeCandidate } from "./merge-result.js";
import { configuredLabels } from '../../../src/bootstrap/config-labels.js';
import { seedScopedPrAssociation } from './scoped-pr-association.js';
import type { execFileSync } from 'node:child_process';
import type { MockedFunction } from 'vitest';
import { resolveLabelConfiguration } from '../../../src/config/cooperative-labels.js';
import { issueInstallation } from '../github-update/issue-installation.js';
import { githubGraphqlInputSchema, githubLabelsInputSchema, readGithubInput } from '../input/github-request.js';
import { data, run, verbState } from '../task-verb-fixture.js';

export function scopeDeliveryFixture(execute: MockedFunction<typeof execFileSync>) {
  const f = verbState.f;
  const config = f.config;
  config.githubReadiness!.stateLabels = readTrackedConfig('tests/fixtures/factory.yaml').githubReadiness!.stateLabels;
  const beta = structuredClone(config);
  const peer = resolveLabelConfiguration({ ...beta.policy, labelPrefix: 'beta:' }, beta.githubReadiness, beta.tasks, beta.priorities);
  beta.policy = peer.policy;
  beta.githubReadiness = peer.readiness;
  issueInstallation(beta);
  const resolved = resolveLabelConfiguration({ ...config.policy, labelPrefix: 'alpha:' }, config.githubReadiness, config.tasks, config.priorities);
  config.policy = resolved.policy;
  config.githubReadiness = resolved.readiness;
  f.pull.body += '\nCloses #8';
  f.issues.get(8)!.labels = ['alpha:ready', 'alpha:i247-managed', 'customer'].map(name => ({ name }));
  f.issues.get(11)!.labels = [{ name: 'beta:ready' }];
  const catalog = [...configuredLabels(config).keys(), ...configuredLabels(beta).keys()].map(name => JSON.stringify({ name })).join('\n');
  const transport = execute.getMockImplementation()!;
  execute.mockImplementation((command, args, options) => {
    const endpoint = String(args?.[1]);
    if (args?.includes('--jq') && args.some(arg => arg.includes('/labels?'))) return catalog;
    if (endpoint === 'graphql' && readGithubInput(options, githubGraphqlInputSchema).query.includes('closingIssuesReferences')) return refreshPullList(22, f.issues.get(11)!);
    const match = /\/issues\/(8|11|17|22)\/labels(?:[/?]|$)/.exec(endpoint);
    if (!match) return transport(command, args, options);
    const target = Number(match[1]) === f.pull.number ? f.pull : f.issues.get(Number(match[1]))!;
    if (args?.includes('POST')) target.labels.push(...readGithubInput(options, githubLabelsInputSchema).labels.map(name => ({ name })));
    if (args?.includes('DELETE')) target.labels = target.labels.filter(label => label.name !== decodeURIComponent(endpoint.split('/').at(-1)!));
    return JSON.stringify(target.labels);
  });
  const state = f.state();
  state.assignment = null;
  state.binding = null;
  f.setState(state);
  run('task-assign', { targetRole: 'implementer', targetSession: data.actors.implementer.sessionId }, data.actors.coordinator);
  run('task-start');
  seedScopedPrAssociation(f);
  return beta;
}


export function completePeerDelivery(beta: ReturnType<typeof scopeDeliveryFixture>, alpha: ReturnType<typeof wireMergeCandidate>, execute: MockedFunction<typeof execFileSync>) {
  const { f } = alpha;
  const alphaWrites = mutationTargets(execute.mock.calls);
  const boundary = execute.mock.calls.length;
  const ownIssue = f.issues.get(11)!;
  const alphaClosed = structuredClone(f.issues.get(8)!);
  const alphaFacts = f.state();
  beta.roles = structuredClone(f.config.roles);
  beta.topology = structuredClone(f.config.topology);
  beta.delivery = structuredClone(f.config.delivery);
  Object.assign(beta.githubReadiness!, {
    delivery: beta.delivery, taskDefaults: structuredClone(f.config.githubReadiness!.taskDefaults),
    decisions: structuredClone(f.config.githubReadiness!.decisions),
  });
  Object.assign(f.pull, { number: 22, html_url: 'https://github.com/maddevsio/i247/pull/22', body: 'Closes #11',
    head: { ...f.pull.head, sha: '9'.repeat(40), ref: 'feature/beta' }, labels: [], merged: false, state: 'open' });
  verbState.branchExists = true;
  const state = () => readIssueFacts(ownIssue, beta.githubReadiness!.taskSections, beta)!;
  const peer = wireMergeCandidate(f, execute, false, { base: alpha.f.pull.base.sha, merge: '7'.repeat(40), actual: '6'.repeat(40), state });
  publishPeerCandidate(beta, state);
  const deliver = () => runTaskVerb(structuredClone(beta), data.actors.coordinator, { command: 'deliver', projectId: beta.id, issue: 11, pr: 22 });
  const reviewed = state().decisions;
  expect(ciSnapshot(beta, { project: beta.id, sha: peer.head, pr: '22' })).toMatchObject({ status: 'success', base_sha: f.pull.base.sha });
  f.pull.base.sha = alpha.actual;
  expect(deliver).toThrow('stale-merge-base');
  expect(state().decisions).toEqual(reviewed);
  expect(f.pull.merged).toBe(false);
  const nextMerge = '5'.repeat(40);
  peer.refresh(alpha.actual, nextMerge, 43);
  expect(deliver()).toMatchObject({ merged: true, closed: true });
  expect(state().delivery?.pr).toBe(22);
  expect(state().deliveryVerification).toMatchObject({ expectedBase: alpha.actual, testedMerge: nextMerge, ci: { run: 43 }, status: 'matched' });
  expect(ownIssue.labels).toEqual([{ name: 'beta:i247-managed' }]);
  expect(f.state()).toEqual(alphaFacts);
  expect(f.issues.get(8)).toEqual(alphaClosed);
  const betaWrites = mutationTargets(execute.mock.calls.slice(boundary));
  expect(alphaWrites.filter(target => /(?:issues|pulls)\/(?:11|22)(?:\/|$)|^(?:merge 22|close 11)$/.test(target))).toEqual([]);
  expect(betaWrites.filter(target => /(?:issues|pulls)\/(?:8|17)(?:\/|$)|^(?:merge 17|close 8)$/.test(target))).toEqual([]);
  expect([...alphaWrites, ...betaWrites].filter(target => /\/actions\/runs\/.*\/cancel$/.test(target))).toEqual([]);
}

function publishPeerCandidate(beta: ReturnType<typeof scopeDeliveryFixture>, state: () => ReturnType<typeof verbState.f.state>) {
  const invoke = (actor: typeof data.actors.implementer, fields: object) => runTaskVerb(beta, actor, { projectId: beta.id, issue: 11, ...fields });
  const assignRole = (targetRole: string, targetSession: string) =>
    invoke(data.actors.coordinator, { command: 'task-assign', targetRole, targetSession });
  assignRole('implementer', data.actors.implementer.sessionId);
  invoke(data.actors.implementer, { command: 'task-start' });
  const facts = state();
  retainFixturePr(facts, 11, 22);
  saveIssueFacts({ ...facts, version: facts.version + 1 }, facts.version, beta);
  invoke(data.actors.implementer, { command: 'task-impl', pr: 22, summary: 'Beta candidate' });
  assignRole('reviewer', data.actors.reviewer.sessionId);
  invoke(data.actors.reviewer, { command: 'review', pr: 22, verdict: 'approve', notes: 'Independent Beta evidence' });
  for (const role of ['acceptor', 'business']) {
    assignRole(role, role);
    invoke({ role, sessionId: role }, { command: 'decide', pr: 22, verdict: 'accept', notes: '## Checked\nAC-01: verified the Beta candidate.' });
  }
}


function mutationTargets(calls: MockedFunction<typeof execFileSync>['mock']['calls']) {
  return calls.flatMap(([program, args, options]) => {
    if (program !== 'gh' || !args || !githubRequest(args, String(options?.input ?? '')).mutation) return [];
    return [args[0] === 'api' ? args[1] : args.slice(1, 3).join(' ')];
  });
}

async function verifyReplayRefusals(c: ReturnType<typeof wireMergeCandidate>, invoke: () => Promise<unknown>) {
  const { f } = c;
  const issue = f.issues.get(8)!;
  const labels = issue.labels;
  const state = f.state();
  issue.labels = [...labels, { name: 'beta:ready' }];
  await expect(invoke()).rejects.toThrow('routing owners alpha:, beta:');
  issue.labels = labels;
  issue.state = 'open';
  await expect(invoke()).rejects.toThrow('missing its active routing marker');
  issue.state = 'closed';
  f.setState({ ...state, delivery: undefined });
  await expect(invoke()).rejects.toThrow('missing its active routing marker');
  f.setState(state);
  const pull = { ...f.pull, head: { ...f.pull.head } };
  for (const mismatch of [{ merged: false }, { head: { ...pull.head, sha: 'f'.repeat(40) } }, { merge_commit_sha: null }]) {
    Object.assign(f.pull, mismatch);
    await expect(invoke()).rejects.toThrow('no longer matches the closed issue and merged PR head');
    Object.assign(f.pull, pull);
  }
  f.pull.merge_commit_sha = 'f'.repeat(40);
  await expect(invoke()).rejects.toThrow('merge commit changed');
  Object.assign(f.pull, pull);
}

export async function verifyScopedReplay(c: ReturnType<typeof wireMergeCandidate>, execute: MockedFunction<typeof execFileSync>, invoke: () => Promise<unknown>) {
  const issue = c.f.issues.get(8)!;
  const transport = execute.getMockImplementation()!;
  const readyLabel = '/issues/8/labels/alpha%3Aready';
  execute.mockImplementation((...args) => {
    if (String(args[1]?.[1]).endsWith(readyLabel) && args[1]?.includes('DELETE')) throw new Error('Deferred scoped label cleanup');
    return transport(...args);
  });
  const input = { command: 'deliver', projectId: c.f.config.id, issue: 8, pr: 17 };
  const result = runTaskVerb(c.f.config, data.actors.coordinator, input);
  expect(result).toMatchObject({ merged: true, closed: true, refreshError: { target: 'issue' } });
  expect(issue.labels.map(label => label.name)).toEqual(['alpha:ready', 'alpha:i247-managed', 'customer']);
  execute.mockImplementation(transport);
  const state = c.f.state();
  const writes = (from: number) => mutationTargets(execute.mock.calls.slice(from));
  const deferred = execute.mock.calls.length;
  expect(await invoke()).toMatchObject({ merged: true, closed: true, refreshError: null });
  expect(writes(deferred)).toEqual([expect.stringContaining(readyLabel)]);
  const completed = execute.mock.calls.length;
  expect(await invoke()).toMatchObject({ merged: true, closed: true, head: c.head });
  const labels = issue.labels;
  issue.labels = [{ name: 'alpha:ready' }, { name: 'customer' }];
  expect(await invoke()).toMatchObject({ merged: true, closed: true, refreshError: { target: 'issue' } });
  expect(issue.labels).toEqual([{ name: 'alpha:ready' }, { name: 'customer' }]);
  issue.labels = labels;
  c.f.setState({ ...state, deliveryVerification: undefined });
  expect(await invoke()).toMatchObject({ merged: true, closed: true, verification: null });
  c.f.setState(state);
  expect(writes(completed)).toEqual([]);
  await verifyReplayRefusals(c, invoke);
  expect(execute.mock.calls.slice(deferred).some(([, args]) => args?.some(arg => arg.includes('/actions/') || arg === 'workflow'))).toBe(false);
  expect(writes(completed)).toEqual([]);
  expect(c.f.state()).toEqual(state);
  expect(issue.labels).toEqual([{ name: 'alpha:i247-managed' }, { name: 'customer' }]);
  expect(c.f.issues.get(11)!.labels).toEqual([{ name: 'beta:ready' }]);
}
