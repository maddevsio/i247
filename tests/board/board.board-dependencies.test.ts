import { nativeTaskFixture } from '../fixtures/native-fixture.js';
import * as ownerBoardFixture from '../fixtures/board-fixture.js';
import { expect, it } from 'vitest';
import * as ownerBoard from '../../src/board/board.js';


it('reads native dependency state independently of prose for an existing canonical assignment', () => {
  ownerBoardFixture.boardState.issues = [ownerBoardFixture.issue(1, ownerBoardFixture.owned(1), 'Historical assigned requirements')];
  ownerBoardFixture.native(1).blockedBy.nodes = [nativeTaskFixture(2)];
  const board = ownerBoard.projectBoard(ownerBoardFixture.boardState.config, 'example');
  expect(board.tasks[0].dependencies.complete).toBe(true);
  expect(board.tasks[0].next.action).toBe('Wait for dependencies; inspect task-status');
  expect(board.actionable).toEqual([]);
});
