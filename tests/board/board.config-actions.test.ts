import { expect, it, vi } from 'vitest';
import { boardState, issue, owned, pull, receipt } from '../fixtures/board-fixture.js';
import { actionTopologyFixture } from '../fixtures/action-topology-fixture.js';
import { projectBoard } from '../../src/board/board.js';
import * as candidateProjection from '../../src/task/task-candidate.js';
import * as taskProjection from '../../src/task/task-status.js';
import * as readinessConfig from '../../src/pr/pr-observation.js';
import * as ci from '../../src/ci/ci.js';
import { nativeCiEvidence } from '../fixtures/fixture.js';

it('uses configured admission actors and submission authority', () => {
  boardState.config = actionTopologyFixture();
  boardState.issues = [issue(1)];
  expect(projectBoard(boardState.config, 'example').tasks[0].next).toEqual({ actor: 'dispatcher', action: 'Verify admission and assign builder' });
});

it('walks reordered individual outcomes, including multiple decision purposes and a human', () => {
  const settings = topologySettings();
  boardState.issues = [issue(1, owned(1))];
  boardState.pulls = [pull(1)];
  const next = () => projectBoard(boardState.config, 'example').tasks[0].next;
  expect(next()).toEqual({ actor: 'dispatcher', action: 'Obtain independent audit (auditor)' });
  settings.taskDefaults!.outcomes.shift();
  vi.mocked(ci.ciSnapshot).mockReturnValue({ ...nativeCiEvidence(), status: 'failure' });
  expect(next()).toEqual({ actor: 'builder', action: 'Inspect current-head CI' });
  vi.mocked(ci.ciSnapshot).mockReturnValue(nativeCiEvidence());
  expect(next()).toEqual({ actor: 'implementer-1', action: 'Publish task-impl (CI green)' });
  boardState.issues = [issue(1, owned(1, 1))];
  expect(next()).toEqual({ actor: 'human', action: 'Obtain independent release (human)' });
  settings.taskDefaults!.outcomes.splice(2, 1);
  expect(next()).toEqual({ actor: 'dispatcher', action: 'Obtain independent inspect (builder)' });
  settings.taskDefaults!.outcomes.pop();
  expect(next()).toEqual({ actor: 'dispatcher', action: 'Run guarded deliver' });
});

it('uses configured decision order and human hints in task-status, retaining CI as an intervening stage', () => {
  const settings = topologySettings();
  settings.delivery = { ...settings.delivery, freshness: 'merge-result' };
  boardState.issues = [issue(1, owned(1, 1))];
  boardState.pulls = [pull(1)];
  vi.mocked(ci.ciSnapshot).mockReturnValue({ ...nativeCiEvidence(), status: 'failure' });
  const next = () => candidateProjection.taskCandidate(readinessConfig.readinessForIssue(settings, 1), taskProjection.projectTaskStatus(settings, 1), boardState.config).next;
  expect(next()).toBe('Assign/record audit (auditor) for this head');
  settings.taskDefaults!.outcomes.shift();
  expect(next()).toContain('CI operator:');
  vi.mocked(ci.ciSnapshot).mockReturnValue(nativeCiEvidence());
  expect(next()).toBe('Assign/record release (human) for this head; Assign/record inspect (builder) for this head');
  settings.taskDefaults!.outcomes.shift();
  vi.mocked(ci.ciSnapshot).mockReturnValue({ ...nativeCiEvidence(), status: 'failure' });
  expect(next()).toContain('release (human)');
});

it('retains the outcome hint when no decision policy owns a required row', () => {
  const settings = topologySettings();
  settings.decisions = {};
  settings.taskDefaults!.outcomes[0].requiredForDelivery = false;
  boardState.issues = [issue(1, owned(1, 1))];
  boardState.pulls = [pull(1)];
  const action = projectBoard(boardState.config, 'example').tasks[0].next;
  expect([action.actor, action.action]).toEqual(['dispatcher', 'Ask human']);
});

it('follows configured stages before any result, retaining pending-publication precedence', () => {
  const settings = topologySettings();
  settings.taskDefaults!.outcomes.unshift({ ...settings.taskDefaults!.outcomes[0], id: 'OPTIONAL', requiredForDelivery: false });
  boardState.issues = [issue(1, owned(1))];
  const config = () => readinessConfig.readinessForIssue(settings, 1);
  const status = taskProjection.projectTaskStatus(settings, 1);
  const next = () => candidateProjection.taskCandidate(config(), status, boardState.config).next;
  expect(status.progress).toBeNull();
  expect(next()).toBe('Obtain independent audit (auditor)');
  settings.taskDefaults!.outcomes.shift();
  settings.taskDefaults!.outcomes[0].requiredForDelivery = false;
  expect(next()).toBe('Obtain independent audit (auditor)');
  settings.taskDefaults!.outcomes.shift();
  expect(next()).toBe('Observe checks');
  settings.taskDefaults!.outcomes.shift();
  expect(next()).toBe(status.next);
  settings.taskDefaults!.outcomes.shift();
  expect(next()).toBe('Obtain independent release (human)');
  status.requirementsCurrent = false;
  expect(next()).toBe(status.next);
  status.requirementsCurrent = true;
  settings.taskDefaults!.outcomes = [];
  expect(next()).toBe(status.next);
});

function topologySettings() {
  boardState.config = actionTopologyFixture();
  return boardState.config.projects.example.githubReadiness!;
}

it('keeps a pending publication ahead of configured pre-result outcomes', () => {
  const settings = topologySettings();
  const pending = owned(1);
  receipt(pending, 'uncertain');
  pending.requests[0].publication!.status = 'pending';
  boardState.issues = [issue(1, pending)];
  boardState.pulls = [pull(1)];
  const status = taskProjection.projectTaskStatus(settings, 1);
  expect(candidateProjection.taskCandidate(readinessConfig.readinessForIssue(settings, 1), status, boardState.config).next).toBe(status.next);
  expect(status.next).toContain('retry the same command');
});

it('derives epic actors from the configured coordinator', () => {
  topologySettings();
  boardState.issues = [{ ...issue(1), labels: [{ name: 'epic' }] }];
  expect(projectBoard(boardState.config, 'example').tasks[0].next.actor).toBe('dispatcher');
});
