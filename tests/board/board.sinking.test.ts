import { expect, it } from 'vitest';
import { boardState, issue, owned } from '../fixtures/board-fixture.js';
import { projectBoard } from '../../src/board/board.js';
import { renderBoard } from '../../src/board/render-board.js';
import { bodyTime } from '../fixtures/github-fixture.js';

it('shows one signal per sinking task and one procedure for the whole board without extra reads', () => {
  boardState.issues = [issue(1, owned(1)), issue(2, owned(2)), issue(3)];
  boardState.config.projects.example.sinking = { ownReturns: 3, externalReturns: 3, ageHours: 2 };
  const now = Date.parse(bodyTime);
  const quiet = projectBoard(boardState.config, 'example', now);
  const count = boardState.calls.length;
  expect(renderBoard(quiet)).not.toContain('Sinking procedure');
  expect(renderBoard(quiet)).not.toContain('⚠ sinking');
  boardState.calls = [];
  const sinking = projectBoard(boardState.config, 'example', now + 2 * 3600000);
  expect(boardState.calls).toHaveLength(count);
  const text = renderBoard(sinking);
  expect(text.match(/⚠ sinking/g)).toHaveLength(2);
  expect(text.match(/Sinking procedure/g)).toHaveLength(1);
  expect(text).toContain('notify the supervisor in one line');
  expect(sinking.tasks[0].sinking).toMatchObject({ ageHours: 2, ownReturns: 0, externalReturns: 0 });
});
