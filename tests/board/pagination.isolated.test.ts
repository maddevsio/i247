import { boardState, issue, pull, native } from '../fixtures/board-fixture.js';
import { execFileSync } from 'node:child_process';
import { expect, it, vi } from 'vitest';
import { z } from 'zod';
import { githubPage } from '../../src/github/graphql-pagination.js';
import { requireNativeDependencies } from '../../src/native/admission.js';
import { projectBoard } from '../../src/board/board.js';
import { graphqlIssue, completePage } from '../fixtures/board-graphql-fixture.js';
import { nativeTaskFixture, nativePage } from '../fixtures/native-fixture.js';
import { githubGraphqlInputSchema, readGithubInput } from '../fixtures/input/github-request.js';

const issuePageSchema = z.looseObject({ nodes: z.array(z.looseObject({ url: z.string() })), pageInfo: githubPage });
const pullPageSchema = z.looseObject({ nodes: z.array(z.looseObject({ labels: z.looseObject({ pageInfo: githubPage }) })) });
const boardReplySchema = z.looseObject({
  data: z.looseObject({
    repository: z.looseObject({ issues: issuePageSchema, pullRequests: pullPageSchema }).optional(),
  }),
});

it('traverses board pages, native relation pages and PR labels through the same shared client', () => {
  boardState.issues = [issue(1), issue(2)]; boardState.pulls = [pull(1)];
  native(1).blockedBy.pageInfo = { hasNextPage: true, endCursor: 'prerequisites' };
  const real = vi.mocked(execFileSync).getMockImplementation()!;
  const cursors: string[] = [];
  vi.mocked(execFileSync).mockImplementation((command, args, options) => {
    const request = readGithubInput(options, githubGraphqlInputSchema);
    if (request.variables.cursor) cursors.push(request.variables.cursor);
    if (request.variables.cursor === 'outer') return JSON.stringify({ data: { repository: { issues: { ...completePage, nodes: [graphqlIssue(boardState.issues[1])] } } } });
    if (request.variables.cursor === 'prerequisites') return JSON.stringify({ data: { node: { blockedBy: { nodes: [{ ...nativeTaskFixture(3), state: 'CLOSED' }], pageInfo: nativePage } }, rateLimit: { cost: 1, remaining: 4999, resetAt: '2026-11-13T01:00:00Z' } } });
    if (request.variables.cursor === 'labels') return JSON.stringify({ data: { node: { id: 'pull-101', labels: { ...completePage, nodes: [{ name: 'external' }] } } } });
    const original = real(command, args, options);
    if (!request.query.includes('pullRequests(first:100')) return original;
    const response = boardReplySchema.parse(JSON.parse(String(original)));
    const { issues, pullRequests } = response.data.repository!;
    issues.nodes = issues.nodes.slice(0, 1);
    issues.pageInfo = { hasNextPage: true, endCursor: 'outer' };
    pullRequests.nodes[0].labels.pageInfo = { hasNextPage: true, endCursor: 'labels' };
    return JSON.stringify(response);
  });
  const board = projectBoard(boardState.config, 'example');
  expect(board.tasks.map(task => task.issue)).toEqual([1, 2]);
  expect(board.tasks[0].dependencies.items[0].satisfied).toBe(true);
  expect(cursors).toEqual(['outer', 'prerequisites', 'labels']);
  expect(vi.mocked(execFileSync).mock.calls.every(call => readGithubInput(call[2], githubGraphqlInputSchema).query.startsWith('query'))).toBe(true);
});

it('refuses incomplete cursors and foreign issue identities before presenting a complete board', () => {
  boardState.issues = [issue(1)];
  const real = vi.mocked(execFileSync).getMockImplementation()!;
  let foreign = false;
  vi.mocked(execFileSync).mockImplementation((...args) => {
    const response = boardReplySchema.parse(JSON.parse(String(real(...args))));
    if (response.data.repository?.issues) {
      if (foreign) response.data.repository.issues.nodes[0].url = 'https://github.com/foreign/repo/issues/1';
      else response.data.repository.issues.pageInfo = { hasNextPage: true, endCursor: null };
    }
    return JSON.stringify(response);
  });
  expect(() => projectBoard(boardState.config, 'example')).toThrow('pagination stalled');
  foreign = true;
  expect(() => projectBoard(boardState.config, 'example')).toThrow('identity mismatch');
});

it('reports a missing native type as an admission refusal even when the body and labels are valid', () => {
  boardState.issues = [issue(1)]; native(1).issueType = null;
  const board = projectBoard(boardState.config, 'example');
  expect(board.tasks[0].next.action).toContain('native issue type missing');
  expect(board.actionable).toEqual([]);
});

it('retains known blockers and refuses admission when a dependency page is unavailable', () => {
  boardState.issues = [issue(1), issue(2)];
  const task = native(1);
  task.blockedBy.nodes = [native(2)];
  task.blockedBy.pageInfo = { hasNextPage: true, endCursor: 'unavailable' };
  const read = vi.mocked(execFileSync).getMockImplementation()!;
  vi.mocked(execFileSync).mockImplementation((command, args, options) => {
    const request = readGithubInput(options, githubGraphqlInputSchema);
    if (request.variables.cursor === 'unavailable') throw new Error('Dependency page unavailable');
    return read(command, args, options);
  });
  const row = projectBoard(boardState.config, 'example').tasks.find(candidate => candidate.issue === 1)!;
  expect(row.dependencies.complete).toBe(false);
  expect(() => requireNativeDependencies(task)).toThrow('Native dependencies are incomplete');
  expect(row.facts.admissionBlockers.map(blocker => blocker.reason)).toEqual(['dependency_inventory_unknown', 'dependency_unresolved']);
  expect(row.facts.advisory.admission.state).toBe('unknown');
  expect(row.actionable).toBe(false);
});
