import { githubRequest } from '../../src/github/github-request.js';
import { writeFileSync } from 'node:fs';
import { testConfigFile } from '../fixtures/config-file.js';
import { requirements } from '../../src/publication/github-requirements.js';
import { throwExternalFailure } from '../fixtures/input/external-failure.js';
import * as ownerBoardFixture from '../fixtures/board-fixture.js';
import { scopedConfigFile } from '../fixtures/fixture.js';
import { execFileSync, spawnSync } from 'node:child_process';
import { expect, it, vi } from 'vitest';
import * as ownerBoard from '../../src/board/board.js';
import * as ownerCli from '../../src/cli/cli.js';

import { boardCi } from '../../src/board/board-ci.js';
import { ciSnapshot } from '../../src/ci/ci.js';
import { readTrackedConfig } from '../../src/config/tracked-config.js';
import { flowFacts } from '../../src/sensors/flow.js';
import { completePage, graphqlHead } from '../fixtures/board-graphql-fixture.js';
import { nativeCiEvidence } from '../fixtures/fixture.js';
import { githubGraphqlInputSchema, readGithubInput } from '../fixtures/input/github-request.js';

const fixtureFile = scopedConfigFile();

it('supports text and JSON CLI, rejects extra selectors and unavailable projects', async () => {
  for (const args of [[], [], ['--config', fixtureFile.path, '--role', 'coordinator'], ['--config', fixtureFile.path, 'extra']]) {
    expect(() => ownerCli.runCli(['board', ...args], vi.fn())).toThrow('board requires');
  }
  for (const format of ['text', 'json']) {
    const output: string[] = [];
    await ownerCli.runCli(['board', '--config', fixtureFile.path, '--format', format], s => output.push(s));
    expect(output.join('')).toContain(format === 'json' ? '"tasks": []' : 'Actionable:');
  }
  expect(() => ownerBoard.projectBoard(ownerBoardFixture.boardState.config, 'missing')).toThrow('readiness');
  delete ownerBoardFixture.boardState.config.githubReadiness;
  expect(() => ownerBoard.projectBoard(ownerBoardFixture.boardState.config, 'example')).toThrow('readiness');
});


it('reads a complete 100-issue response larger than 1 MiB through the bounded GraphQL transport', () => {
  ownerBoardFixture.boardState.issues = Array.from({ length: 100 }, (_, i) => ownerBoardFixture.issue(i + 1, null, ownerBoardFixture.body + 'x'.repeat(12000)));
  const board = ownerBoard.projectBoard(ownerBoardFixture.boardState.config, 'example');
  expect(board.tasks).toHaveLength(100);
  expect(ownerBoardFixture.boardState.calls).toEqual(['graphql', 'graphql']);
  expect(execFileSync).toHaveBeenCalledWith('gh', expect.arrayContaining(['graphql']), expect.objectContaining({ maxBuffer: 16 * 1024 * 1024 }));
});

it('refuses an oversized response clearly and preserves unrelated process failures', () => {
  const oversized = 'x'.repeat(16 * 1024 * 1024 + 1);
  vi.mocked(execFileSync).mockImplementation((_command, _args, options) => {
    const limit = (options as { maxBuffer: number }).maxBuffer;
    expect(Buffer.byteLength(oversized)).toBeGreaterThan(limit);
    throw Object.assign(new Error('spawnSync gh ENOBUFS'), { code: 'ENOBUFS', stdout: oversized });
  });
  expect(() => ownerBoard.projectBoard(ownerBoardFixture.boardState.config, 'example')).toThrow('GitHub response exceeds the 16 MiB request limit; observation incomplete');
  vi.mocked(execFileSync).mockImplementation(() => { throw Object.assign(new Error('Timed out'), { code: 'ETIMEDOUT' }); });
  expect(() => ownerBoard.projectBoard(ownerBoardFixture.boardState.config, 'example')).toThrow('GitHub temporarily unavailable');
  for (const failure of [new Error('Denied'), 'process failed']) {
    vi.mocked(execFileSync).mockImplementation(() => throwExternalFailure(failure));
    try { ownerBoard.projectBoard(ownerBoardFixture.boardState.config, 'example'); expect.fail('Expected transport failure'); }
    catch (error) { expect(error).toBe(failure); }
  }
});


it('projects superseded receipts from the PR list without extra reads or retrying them', () => {
  const state = ownerBoardFixture.owned(1);
  ownerBoardFixture.receipt(state, 'old-head');
  state.requests[0].publication = { pr: 101, sha: 'b'.repeat(40), workCycle: 1, status: 'pending', error: 'Head changed' };
  ownerBoardFixture.boardState.issues = [ownerBoardFixture.issue(1, state)]; ownerBoardFixture.boardState.pulls = [ownerBoardFixture.pull(1)];
  const board = ownerBoard.projectBoard(ownerBoardFixture.boardState.config, 'example');
  expect(board.tasks[0].next.action).toBe('Publish task-impl (CI green)');
  expect(board.tasks[0].readiness?.publication).toBe('superseded — old-head; never retry');
  expect(ownerBoardFixture.boardState.calls).toHaveLength(3);
});


it('reads mixed historical and managed issues through the CLI without extra GitHub calls', async () => {
  const { config } = ownerBoardFixture.boardState;
  const sections = ['Проблема / цель', 'Входит в задачу', 'Не входит в задачу', 'Критерии готовности'];
  config.githubReadiness!.taskSections = sections;
  const historical = ownerBoardFixture.owned(2);
  historical.assignment!.active = false;
  ownerBoardFixture.receipt(historical, 'completed');
  const active = ownerBoardFixture.owned(3);
  const currentBody = sections.map(section => `## ${section}\n\nDetails`).join('\n\n');
  active.requirements = requirements(currentBody, sections);
  ownerBoardFixture.receipt(active, 'old-head');
  Object.assign(active.requests[0].publication!, { status: 'pending', sha: 'b'.repeat(40) });
  const { issue, pull, boardState } = ownerBoardFixture;
  boardState.issues = [issue(1), issue(2, historical), issue(3, active, currentBody)];
  boardState.pulls = [pull(3)];
  const fixture = testConfigFile();
  writeFileSync(fixture.path, JSON.stringify(config));
  const args = ['board', '--config', fixture.path, '--format', 'json'];
  const output: string[] = [];
  await ownerCli.runCli(args, line => output.push(line));
  const report = JSON.parse(output.join('')) as ReturnType<typeof ownerBoard.projectBoard>;
  expect(report.tasks.map(task => task.issue).sort()).toEqual([1, 2, 3]);
  expect(report.tasks.find(task => task.issue === 3)?.readiness?.publication).toBe('superseded — old-head; never retry');
  expect(boardState.calls).toEqual(['graphql', 'graphql', 'graphql']);
  const requests = vi.mocked(execFileSync).mock.calls.filter(([command]) => command === 'gh');
  expect(requests.map(([, args, options]) => githubRequest(args ?? [], String(options?.input ?? '')).mutation)).toEqual([false, false, false]);
  boardState.issues = [issue(3, active)];
  await expect(async () => ownerCli.runCli(args, vi.fn())).rejects.toThrow('Issue lacks configured task sections');
});

it('reuses organization definitions from the same board observation', () => {
  ownerBoardFixture.boardState.includeCatalog = true;
  ownerBoardFixture.boardState.issues = [ownerBoardFixture.issue(1)];
  expect(ownerBoard.projectBoard(ownerBoardFixture.boardState.config, 'example').tasks).toHaveLength(1);
  expect(ownerBoardFixture.boardState.calls).toEqual(['graphql']);
});

function checkFixture(size: number, status: 'success' | 'pending' | 'failure' | 'unavailable') {
  const native = nativeCiEvidence();
  const jobStatus = status === 'pending' ? 'in_progress' : 'completed';
  const conclusions = { pending: null, failure: 'failure', success: 'success', unavailable: 'success' };
  const run = { ...native.run, status: jobStatus, conclusion: conclusions[status] };
  const required = { ...native.jobs[0], status: run.status, conclusion: run.conclusion };
  const requiredIndex = status === 'unavailable' ? 0 : size - 1;
  const jobs = Array.from({ length: size }, (_, index) => index === requiredIndex ? required : {
    ...required, id: required.id + index + 1, name: `extra-${index}`, html_url: `${required.html_url}-${index}`,
  });
  const head = graphqlHead();
  const suite = head.checkSuites.nodes[0];
  suite.checkRuns = {
    pageInfo: { hasNextPage: size > 20 },
    nodes: jobs.slice(0, 20).map(job => ({
      ...suite.checkRuns.nodes[0], name: job.name, url: job.html_url, detailsUrl: job.html_url,
    })),
  };
  return { run, jobs, head };
}

it.each([
  [1, 'success', 1],
  [15, 'success', 1],
  [101, 'success', 4],
  [101, 'pending', 4],
  [101, 'failure', 4],
  [101, 'unavailable', 4],
] as const)('projects %i checks as %s through board and flow in %i CI reads', (size, status, calls) => {
  const { config } = ownerBoardFixture.boardState;
  const workflow = readTrackedConfig('tests/fixtures/workflow-no-acceptor.yaml');
  config.workflow = workflow.workflow;
  config.githubReadiness!.decisions = workflow.githubReadiness!.decisions;
  config.githubReadiness!.taskDefaults = workflow.githubReadiness!.taskDefaults;
  Object.assign(config.roles, workflow.roles);
  const first = ownerBoardFixture.pull(1);
  const second = ownerBoardFixture.pull(2);
  second.head.sha = 'b'.repeat(40);
  Object.assign(ownerBoardFixture.boardState, {
    issues: [ownerBoardFixture.issue(1, ownerBoardFixture.owned(1, 1)), ownerBoardFixture.issue(2)],
    pulls: [first, second],
  });
  vi.mocked(boardCi).mockRestore();
  vi.mocked(ciSnapshot).mockRestore();

  const { run, jobs, head } = checkFixture(size, status);
  const original = vi.mocked(execFileSync).getMockImplementation()!;
  const ciReads: string[] = [];
  vi.mocked(execFileSync).mockImplementation((command, args, options) => {
    const endpoint = args![1];
    if (endpoint === 'graphql') {
      const { query } = readGithubInput(options, githubGraphqlInputSchema);
      if (query.includes('checkRuns')) {
        ownerBoardFixture.boardState.calls.push(endpoint);
        expect(query).toContain('checkRuns(first:20)');
        return JSON.stringify({ data: { repository: {
          [`head${first.head.sha}`]: head,
          [`head${second.head.sha}`]: { oid: second.head.sha, checkSuites: { ...completePage, nodes: [] } },
        } } });
      }
    }
    return original(command, args, options);
  });
  const spawn = vi.mocked(spawnSync).getMockImplementation()!;
  vi.mocked(spawnSync).mockImplementation((command, args, options) => {
    const endpoint = args?.[3] ?? '';
    if (command !== 'gh' || !endpoint.includes('/actions/')) return spawn(command, args, options);
    ciReads.push(endpoint);
    const respond = (body: unknown) => ({ status: 0, stdout: JSON.stringify(body), stderr: '', output: [], pid: 0, signal: null });
    if (endpoint.includes('/workflows/')) return respond({ total_count: 1, workflow_runs: [run] });
    if (!endpoint.includes('/jobs?')) return respond(run);
    const tail = status === 'unavailable' ? [] : jobs.slice(100);
    const page = endpoint.endsWith('&page=2') ? tail : jobs.slice(0, 100);
    return respond({ total_count: size, jobs: page });
  });
  const board = ownerBoard.projectBoard(config, 'example');
  vi.mocked(spawnSync).mockImplementation(spawn);
  expect(board.tasks.find(task => task.issue === 1)?.ci?.status).toBe(status);
  expect(board.tasks.find(task => task.issue === 2)?.ci?.status).toBe('no-run');
  expect(flowFacts(config, board, Date.parse('2027-01-01')).greenPrs).toEqual(status === 'success' ? [101] : []);
  expect(ciReads).toHaveLength(calls);
  expect(ownerBoardFixture.boardState.calls).toEqual(['graphql', 'graphql', 'graphql']);
});
