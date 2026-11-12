import * as ownerBoardFixture from './board-fixture.js';
import { expect, it } from 'vitest';
import * as ownerBoard from '../src/board.js';


it('preserves dependency uncertainty for an existing canonical assignment', () => {
  ownerBoardFixture.boardState.issues = [ownerBoardFixture.issue(1, ownerBoardFixture.owned(1), 'Historical assigned requirements')];
  const board = ownerBoard.projectBoard(ownerBoardFixture.boardState.config, 'example');
  expect(board.tasks[0].dependencies.complete).toBe(false);
  expect(board.tasks[0].next.action).toBe('Wait for dependencies; inspect task-status');
  expect(board.actionable).toEqual([]);
});
