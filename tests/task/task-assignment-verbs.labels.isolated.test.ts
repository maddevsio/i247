import { labelsFixture } from '../fixtures/task-fields/labels-fixture.js';
import { assignmentProposal } from '../fixtures/task-fields/labels-admission-fixture.js';
import * as graphql from '../../src/github/github-graphql.js';
import { expect, it, vi } from 'vitest';
import { taskFieldsDriver } from '../../src/task-fields/task-fields-driver.js';
import { readBodyState, replaceBodyState } from '../../src/publication/github-body.js';
import * as githubProcess from '../../src/github/github-process.js';
import { requirements } from '../../src/publication/github-requirements.js';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));

it('refuses actual assignment for open body dependencies and admits after verified closure', () => {
  const f = labelsFixture();
  const issue = f.add(1);
  f.add(2);
  const contract = f.config.githubReadiness!;
  contract.intakeApprovals = { 1: { authorId: 'fixture-author', requirements: requirements(issue.body, contract.taskSections).hash } };
  f.controls.before = (endpoint, method) => method === 'GET' && endpoint.endsWith('/issues/1')
    ? JSON.stringify({ ...issue, user: { type: 'User', node_id: 'fixture-author' } }) : undefined;

  const peer = taskFieldsDriver(f.project).readIssue(f.repository, 2);
  const state = readBodyState(issue.body, issue.html_url)!;
  state.taskFields = { blockedBy: [peer] };
  issue.body = replaceBodyState(issue.body, state);
  vi.spyOn(githubProcess, 'githubCore').mockReturnValue(null);
  vi.spyOn(graphql, 'githubGraphqlQuota').mockReturnValue(null);
  const assign = () => assignmentProposal(f.config, 1);
  expect(assign).toThrow('Open native dependencies');
  f.issues.get(2)!.state = 'closed';
  expect(assign()).toMatchObject({ action: 'assign', targetRole: 'implementer', targetSession: 'worker-labels' });
  expect(f.calls.every(call => call.method === 'GET')).toBe(true);
});
