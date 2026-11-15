import * as ownerBoardFixture from '../fixtures/board-fixture.js';
import { scopedConfigFile } from '../fixtures/fixture.js';
import { execFileSync } from 'node:child_process';
import { expect, it, vi } from 'vitest';
import * as ownerBoard from '../../src/board/board.js';
import * as ownerCli from '../../src/cli/cli.js';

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
  expect(board.tasks[0].next.action).toBe('Publish task-impl (CI green)');
  expect(board.tasks[0].readiness?.publication).toBe('superseded — old-head; never retry');
  expect(ownerBoardFixture.boardState.calls).toHaveLength(3);
});


it('reuses organization definitions from the same board observation', () => {
  ownerBoardFixture.boardState.includeCatalog = true;
  ownerBoardFixture.boardState.issues = [ownerBoardFixture.issue(1)];
  expect(ownerBoard.projectBoard(ownerBoardFixture.boardState.config, 'example').tasks).toHaveLength(1);
  expect(ownerBoardFixture.boardState.calls).toEqual(['graphql']);
});
