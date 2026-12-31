import { labelsFixture, observeIssueComments } from '../fixtures/task-fields/labels-fixture.js';
import { projectBoard } from '../../src/board/board.js';
import { z } from "zod";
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

const labelNames = z.array(z.string());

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

it('assigns scoped work using separate stores on one personal labels repository', () => {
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
  transport.dropActive = true;
  expect(() => assign(alpha, first.number)).toThrow('routing marker update unverified');
  const retained = f.read(first.html_url, first.body)?.assignment?.id;
  expect(first.labels.map(label => label.name)).not.toContain('alpha:i247-active');
  transport.dropActive = false;
  expect(assign(structuredClone(alpha), first.number).result).toMatchObject({ status: 'recorded' });
  expect(f.read(first.html_url, first.body)?.assignment?.id).toBe(retained);
  expect(f.read(first.html_url, first.body)?.assignment?.active).toBe(true);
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
    const route = /\/issues\/(\d+)\/labels(?:\?|\/|$)/.exec(endpoint);
    if (!route) return;
    const issue = f.issues.get(Number(route[1]))!;
    if (method === 'POST') {
      const added = labelNames.parse(input.labels).filter(name => !control.dropActive || !name.endsWith(':i247-active'));
      issue.labels.push(...added.map(name => ({ name })));
    }
    if (method === 'DELETE') {
      const name = decodeURIComponent(endpoint.split('/').at(-1)!);
      issue.labels = issue.labels.filter(label => label.name !== name);
    }
    return JSON.stringify(issue.labels);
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
  expect(issue.labels.map(label => label.name)).toContain('alpha:i247-active');

  issue.labels = issue.labels.filter(label => label.name !== 'beta:ready');
  release();
  expect(issue.labels.map(label => label.name)).not.toContain('alpha:i247-active');
  expect(issue.labels.map(label => label.name)).toEqual(expect.arrayContaining(['alpha:i247-managed', 'customer']));
  expect(f.read(issue.html_url, issue.body)?.assignment?.active).toBe(false);
}
