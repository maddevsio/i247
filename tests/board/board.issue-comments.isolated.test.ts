import { expect, it } from 'vitest';
import { boardState, body, issue, owned, pull } from '../fixtures/board-fixture.js';
import { projectBoard } from '../../src/board/board.js';
import { checkpointRecord, renderCommentRecord } from '../../src/publication/github-comment-record.js';
import { issueRecordAnchor } from '../../src/publication/github-issue-records.js';
import { flowFacts } from '../../src/sensors/flow.js';
import { projectTaskStatus } from '../../src/task/task-status.js';

it('uses the comment-backed assignment and exact candidate in task status, board and flow', () => {
  const generation = 'a'.repeat(64);
  const state = owned(8, 3);
  const row = issue(8, null, issueRecordAnchor(generation) + '\n' + body);
  boardState.config.tasks.maxActive = 1;
  boardState.issues.push(row);
  boardState.pulls.push(pull(8));
  boardState.comments.push({ id: 1, body: renderCommentRecord(checkpointRecord(state, generation), ''), html_url: row.html_url + '#issuecomment-1',
    user: { login: boardState.config.githubReadiness!.bodyWriter } });
  const now = Date.parse('2026-11-12T00:00:00Z');
  const board = projectBoard(boardState.config, 'example', now);
  const task = projectTaskStatus(boardState.config.githubReadiness!, 8, now);
  expect(board.tasks[0]).toMatchObject({ owner: task.owner, assignment: task.assignment, source: 'managed-comments',
    pr: { number: task.candidatePr, head: task.candidate } });
  expect(flowFacts(boardState.config, board, now).freeSlots).toBe(0);
});
