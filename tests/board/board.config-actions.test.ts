import { expect, it, vi } from 'vitest';
import { boardState, issue, owned, pull } from '../fixtures/board-fixture.js';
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
  boardState.config = actionTopologyFixture();
  const settings = boardState.config.projects.example.githubReadiness!;
  boardState.issues = [issue(1, owned(1))];
  boardState.pulls = [pull(1)];
  const next = () => projectBoard(boardState.config, 'example').tasks[0].next;
  expect(next()).toEqual({ actor: 'dispatcher', action: 'Obtain independent audit' });
  settings.taskDefaults!.outcomes.shift();
  vi.mocked(ci.ciSnapshot).mockReturnValue({ ...nativeCiEvidence(), status: 'failure' });
  expect(next()).toEqual({ actor: 'builder', action: 'Inspect current-head CI' });
  vi.mocked(ci.ciSnapshot).mockReturnValue(nativeCiEvidence());
  expect(next()).toEqual({ actor: 'implementer-1', action: 'Publish task-result (CI green)' });
  boardState.issues = [issue(1, owned(1, 1))];
  expect(next()).toEqual({ actor: 'human', action: 'Obtain independent release' });
  settings.taskDefaults!.outcomes.splice(2, 1);
  expect(next()).toEqual({ actor: 'dispatcher', action: 'Obtain independent inspect' });
  settings.taskDefaults!.outcomes.pop();
  expect(next()).toEqual({ actor: 'dispatcher', action: 'Run guarded deliver' });
});

it('uses configured decision order and human hints in task-status, retaining CI as an intervening stage', () => {
  boardState.config = actionTopologyFixture();
  const settings = boardState.config.projects.example.githubReadiness!;
  settings.delivery = { freshness: 'merge-result' };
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
  boardState.config = actionTopologyFixture();
  const settings = boardState.config.projects.example.githubReadiness!;
  settings.decisions = {};
  settings.taskDefaults!.outcomes[0].requiredForDelivery = false;
  boardState.issues = [issue(1, owned(1, 1))];
  boardState.pulls = [pull(1)];
  expect(projectBoard(boardState.config, 'example').tasks[0].next).toEqual({ actor: 'dispatcher', action: 'Ask human' });
});
