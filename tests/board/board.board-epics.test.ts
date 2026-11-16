import { boardState, issue, native, owned, pull } from '../fixtures/board-fixture.js';
import { expect, it } from 'vitest';
import { projectBoard } from '../../src/board/board.js';
import { renderBoard } from '../../src/board/render-board.js';
import { nativeTaskFixture } from '../fixtures/native-fixture.js';

it('lists native children in order, including closed children absent from the open inventory', () => {
  boardState.issues = [issue(1), issue(2), issue(3)];
  native(1).subIssues.nodes = [{ ...nativeTaskFixture(4), state: 'CLOSED' }, nativeTaskFixture(2)];
  native(2).parent = nativeTaskFixture(1);
  native(3).parent = nativeTaskFixture(1);
  const board = projectBoard(boardState.config, 'example');
  expect(board.tasks[0].next.action).toBe('epic · children: #2 open, #3 open, #4 closed');
  expect(board.tasks[0].actionable).toBe(false);
  expect(board.actionable.map(row => row.issue)).toEqual([2, 3]);
  expect(renderBoard(board).split('\n').find(line => line.startsWith('#1 '))).toContain('epic · children: #2 open, #3 open, #4 closed');
});

it.each([
  { name: 'all children closed', parent: () => issue(1), children: [2, 3].map(number => ({ ...nativeTaskFixture(number), state: 'CLOSED' as const })), pulls: [],
    expected: 'epic · children: #2 closed, #3 closed · close when all children closed' },
  { name: 'a childless labelled epic without task metadata', parent: () => ({ ...issue(1, null, null), labels: [{ name: 'Epic' }] }), children: [], pulls: [],
    expected: 'epic · children: —' },
  { name: 'an assigned parent with a candidate', parent: () => issue(1, owned(1, 3)), children: [nativeTaskFixture(2)], pulls: [pull(1)],
    expected: 'epic · children: #2 open' },
])('keeps $name out of assignable work', ({ parent, children, pulls, expected }) => {
  boardState.issues = [parent()];
  native(1).subIssues.nodes = children;
  boardState.pulls = pulls;
  const board = projectBoard(boardState.config, 'example');
  expect(board.tasks[0].next.action).toBe(expected);
  expect(board.actionable).toEqual([]);
});

it('does not interpret historical Parent prose as native hierarchy', () => {
  boardState.issues = [issue(1), issue(2, null, '| Parent | #1 |')];
  expect(projectBoard(boardState.config, 'example').tasks[0].next.action).toBe('Verify admission and assign implementer');
});
