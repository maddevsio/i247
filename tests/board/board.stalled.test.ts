import { expect, it } from 'vitest';
import { boardState, issue, owned } from '../fixtures/board-fixture.js';
import { projectBoard } from '../../src/board/board.js';
import { renderBoard } from '../../src/board/render-board.js';
import { bodyTime } from '../fixtures/github-fixture.js';

it('shows one signal per stalled task and selected-advice guidance once without extra reads', () => {
  boardState.issues = [issue(1, owned(1)), issue(2, owned(2)), issue(3)];
  boardState.config.tasks.stall = { ownReturns: 3, externalReturns: 3, afterHours: 2 };
  const now = Date.parse(bodyTime);
  const quiet = projectBoard(boardState.config, 'example', now);
  const count = boardState.calls.length;
  expect(renderBoard(quiet)).not.toContain('Use the selected stalled-task advice');
  expect(renderBoard(quiet)).not.toContain('⚠ stalled');
  boardState.calls = [];
  const stalled = projectBoard(boardState.config, 'example', now + 2 * 3600000);
  expect(boardState.calls).toHaveLength(count);
  const text = renderBoard(stalled);
  expect(text.match(/⚠ stalled/g)).toHaveLength(2);
  expect(text.match(/Use the selected stalled-task advice/g)).toHaveLength(1);
  expect(text).toContain('Identify the remaining user outcome and remove unnecessary scope.');
  expect(stalled.tasks[0].stalled).toMatchObject({ ageHours: 2, totalAgeHours: 2, ageBaseline: 'assignment', ownReturns: 0, externalReturns: 0 });
});

it('keeps the detector and observed triage reaction when advice is disabled, without inventing progress', () => {
  const state = owned(4);
  state.triage = { requestId: 'triage', assignmentId: state.assignment!.id, at: bodyTime, action: 'keep', reason: 'Await stable contract',
    role: 'coordinator', sessionId: 'thread-c', counts: { ownReturns: 0, externalReturns: 0, ageHours: 0 } };
  boardState.issues = [issue(4, state)];
  boardState.config.tasks.stall = { ownReturns: 3, externalReturns: 3, afterHours: 1, advice: { enabled: false, rules: [] } };
  const board = projectBoard(boardState.config, 'example', Date.parse(bodyTime) + 2 * 3600000);
  expect(board.tasks[0].stalled).toMatchObject({ advice: null, ageBaseline: 'triage', reaction: { outcome: 'unknown', proof: null } });
  const text = renderBoard(board);
  expect(text).toContain('⚠ stalled');
  expect(text).toContain('Triage keep: Await stable contract; next proof: unknown; outcome: unknown');
  expect(text).not.toContain('Use the selected stalled-task advice');
});
