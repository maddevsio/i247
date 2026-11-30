import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import { boardState, issue, owned, pull } from '../fixtures/board-fixture.js';
import { withStartupFixture } from '../fixtures/onboarding/startup.js';
import { selectPriorWorkflowSchema } from '../config/state/fixtures/prior-workflow-schema.js';
import { renderBoard } from '../../src/board/render-board.js';
import { projectBoard } from '../../src/board/board.js';
import { showGithubTask } from '../../src/cli/github-cli-read.js';
import { requirementsText } from '../../src/cli/markdown-source.js';
import { setConfigSource } from '../../src/config/config-source.js';
import { migrateWorkflowDatabase, workflowDatabasePath } from '../../src/config/state/workflow-migrations.js';
import { flowFacts } from '../../src/sensors/flow.js';
import { readinessForIssue } from '../../src/pr/pr-observation.js';
import { finishQueueAssignment, recordQueueAssignment } from '../../src/runtime/management-queue-state.js';
import { bindWorkflowImplementer, managementKey, recordManagementRun } from '../../src/runtime/management-state.js';

it('projects three continuous assignments and releases exactly one slot when a task finishes', async () => {
  await withStartupFixture(async fixture => {
    const { path } = fixture;
    const config = setConfigSource(boardState.config, path);
    config.state = fixture.config.state;
    config.tasks.maxActive = 3;
    config.t3 = { environmentId: 'fixture', management: {
      ref: 'i247-management', exclusiveAssignmentAuthority: true, params: { project: 'fixture', taskBase: 'main' },
    } };
    boardState.issues = [issue(1), issue(2), issue(3)];
    const board = () => projectBoard(config, config.id);
    const key = managementKey(path);
    expect(flowFacts(config, board()).freeSlots).toBeNull();
    migrateWorkflowDatabase(workflowDatabasePath(config, true), key);
    expect(board().workflowAssignments).toBeNull();
    const parent = 'queue-run';
    await recordManagementRun(config, key, () => ({ runId: parent, workflow: 'i247-management', status: 'running' }));
    expect(board().workflowAssignments).toEqual([]);
    const assignments = [];
    for (const number of [1, 2, 3]) {
      const requirements = createHash('sha256').update(requirementsText(issue(number).body!)).digest('hex');
      const assignment = (await recordQueueAssignment(config, key, {
        parent, checkpoint: String(number), coordinator: { threadId: 'coordinator', environment: 'fixture' }, issue: number,
      }, () => ({ requirements, external: [] })))!;
      const threadId = `worker-${number}`;
      await bindWorkflowImplementer(config, key, assignment, { threadId, environment: 'fixture' });
      assignments.push(assignment);
      expect(await statusAt(path, number)).toMatchObject({ workflowAssignment: assignment, threadId,
        ownerRole: 'implementer', next: 'Read the assigned T3 workflow for the current action.',
        advisory: { admission: { state: 'no', reason: 'active_workflow_assignment', next: 'Read the assigned T3 workflow for the current action.' } } });
    }
    const occupied = board();
    expect(occupied.workflowAssignments).toEqual([1, 2, 3]);
    expect(renderBoard(occupied)).toContain('Active T3 assignments: 3');
    expect(occupied.tasks.every(task => !task.actionable && !task.next.action.includes('Verify admission and assign'))).toBe(true);
    expect(flowFacts(config, occupied)).toMatchObject({ freeSlots: 0, readyIssues: [] });
    checkReviewGuidance(board);
    await finishQueueAssignment(config, key, assignments[0]);
    const remaining = board();
    expect(remaining.workflowAssignments).toEqual([2, 3]);
    expect(flowFacts(config, remaining)).toMatchObject({ freeSlots: 1, readyIssues: [1] });
    expect(await statusAt(path, 1)).not.toHaveProperty('workflowAssignment');
    checkUnavailable(config, path);
    expect(await statusAt(path, 2)).not.toHaveProperty('workflowAssignment');
    config.t3.management!.params.issue = 2;
    expect(board().workflowAssignments).toBeUndefined();
  });
});

function checkReviewGuidance(board: () => ReturnType<typeof projectBoard>) {
  boardState.pulls = [pull(2)];
  expect(board().tasks[1]).toMatchObject({
    assignment: null,
    facts: { workflowAssignment: { issue: 2 } },
    actionable: true,
    next: { action: 'Publish task-impl (CI green)' },
  });
  boardState.issues[1] = issue(2, owned(2, 1));
  const review = board().tasks[1];
  expect(review).toMatchObject({
    facts: { workflowAssignment: { issue: 2 } },
    actionable: true,
  });
  expect(review.next.action).toContain('Obtain independent review');
  boardState.pulls = [];
  boardState.issues[1] = issue(2);
}

function checkUnavailable(config: typeof boardState.config, path: string) {
  expect(projectBoard({ ...config }, config.id).workflowAssignments).toBeNull();
  const database = new (process.getBuiltinModule('node:sqlite').DatabaseSync)(workflowDatabasePath(config));
  try {
    selectPriorWorkflowSchema(database, 1);
  } finally {
    database.close();
  }
  setConfigSource(config, path);
  boardState.issues[2] = issue(3, owned(3));
  const unknown = projectBoard(config, config.id);
  expect(unknown.workflowAssignments).toBeNull();
  expect(renderBoard(unknown)).toContain('Active T3 assignments: unknown');
  expect(unknown.tasks[0].next.action).toBe('Verify T3 assignment occupancy before assigning work');
  expect(unknown.tasks[2].owner).toBe('implementer-3');
  expect(flowFacts(config, unknown)).toMatchObject({ freeSlots: null, readyIssues: [] });
}

async function statusAt(path: string, number: number) {
  const config = boardState.config;
  const settings = readinessForIssue({ ...config.githubReadiness!, policy: config.policy }, number);
  let json = '';
  await showGithubTask({ config, settings }, String(number), { config: path, project: config.id, format: 'json' }, value => { json = value; });
  return JSON.parse(json) as unknown;
}
