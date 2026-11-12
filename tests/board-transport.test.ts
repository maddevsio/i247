import { scopedConfigFile } from './fixture.js';
import * as ownerBoardFixture from './board-fixture.js';
import { execFileSync } from 'node:child_process';
import { expect, it, vi } from 'vitest';
import * as ownerBoard from '../src/board.js';
import * as ownerCli from '../src/cli.js';

const fixtureFile = scopedConfigFile();

it('supports text and JSON CLI, rejects extra selectors and unavailable projects', async () => {
  for (const args of [[], ['--project', 'example'], ['--config', fixtureFile.path, '--project', 'example', '--role', 'coordinator'], ['--config', fixtureFile.path, '--project', 'example', 'extra']]) {
    expect(() => ownerCli.runCli(['board', ...args], vi.fn())).toThrow('board requires');
  }
  for (const format of ['text', 'json']) {
    const output: string[] = [];
    await ownerCli.runCli(['board', '--config', fixtureFile.path, '--project', 'example', '--format', format], s => output.push(s));
    expect(output.join('')).toContain(format === 'json' ? '"tasks": []' : 'Actionable:');
  }
  expect(() => ownerBoard.projectBoard(ownerBoardFixture.boardState.config, 'missing')).toThrow('readiness');
  delete ownerBoardFixture.boardState.config.projects.example.githubReadiness;
  expect(() => ownerBoard.projectBoard(ownerBoardFixture.boardState.config, 'example')).toThrow('readiness');
});


it('reads a paginated issue response larger than 1 MiB through the bounded process transport', () => {
  const page = JSON.stringify(Array.from({ length: 100 }, (_, i) => ownerBoardFixture.issue(i + 1, null, ownerBoardFixture.body + 'x'.repeat(12000), 'closed')));
  expect(Buffer.byteLength(page)).toBeGreaterThan(1024 * 1024);
  vi.mocked(execFileSync).mockImplementation((command, args, options) => {
    expect(command).toBe('gh');
    const endpoint = args![1]; ownerBoardFixture.boardState.calls.push(endpoint);
    const response = endpoint.includes('/pulls?') ? '[]' : endpoint.endsWith('page=1') ? page : JSON.stringify([ownerBoardFixture.issue(101, null, ownerBoardFixture.header('#1'))]);
    const limit = (options as { maxBuffer: number }).maxBuffer;
    expect(limit).toBe(16 * 1024 * 1024);
    if (Buffer.byteLength(response) > limit) throw Object.assign(new Error('spawnSync gh ENOBUFS'), { code: 'ENOBUFS' });
    return response;
  });
  const board = ownerBoard.projectBoard(ownerBoardFixture.boardState.config, 'example');
  expect(board.tasks.map(task => task.issue)).toEqual([101]);
  expect(board.tasks[0].dependencies.items[0].satisfied).toBe(true);
  expect(ownerBoardFixture.boardState.calls).toHaveLength(3);
  expect(ownerBoardFixture.boardState.calls.slice(0, 2)).toEqual([1, 2].map(page => `repos/maddevsio/project-24-7/issues?state=all&per_page=100&page=${page}`));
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
  expect(() => ownerBoard.projectBoard(ownerBoardFixture.boardState.config, 'example')).toThrow('GitHub unavailable (network timeout); retry the same command');
  for (const failure of [new Error('Denied'), 'process failed']) {
    vi.mocked(execFileSync).mockImplementation(() => { throw failure; });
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
  expect(board.tasks[0].next.action).toBe('Publish task-result (CI green)');
  expect(board.tasks[0].readiness?.publication).toBe('superseded — old-head; never retry');
  expect(ownerBoardFixture.boardState.calls).toHaveLength(2 + ownerBoardFixture.boardState.pulls.length);
});
