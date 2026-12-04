import { execFileSync } from 'node:child_process';
import { beforeEach, expect, it, vi } from 'vitest';
import { projectTaskStatus } from '../../src/task/task-status.js';
import { updateGithubTask } from '../../src/task/github-update.js';
import { requirements } from '../../src/publication/github-requirements.js';
import { readinessForIssue } from '../../src/pr/pr-observation.js';
import { retirePublications } from '../../src/publication/publication-state.js';
import { bodyTime, canonicalState, canonicalText, checkpointRequest, githubFixture, pendingPublicationState } from '../fixtures/github-fixture.js';
import { actors, previousSha } from '../fixtures/fixture.js';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
let f: ReturnType<typeof githubFixture>;
beforeEach(() => { vi.mocked(execFileSync).mockReset(); f = githubFixture(); });

it('updates current progress on a near-limit Issue without copying its text or writing a card', () => {
  const prose = canonicalText.padEnd(65_000, 'p');
  const state = canonicalState();
  state.requirements = requirements(prose);
  f.setState(state, prose);
  const request = checkpointRequest(state, 'near-cap-checkpoint');
  updateGithubTask(f.config, actors.implementer, request);
  expect(f.issues.get(8)!.body).toBe(prose);
  expect(f.calls.every(call => !call.patch)).toBe(true);
  expect(f.comments.size).toBe(0);
  expect(f.state().requests.at(-1)?.command).toMatchObject({ assignmentId: 'owned-work', exit: 0 });
  expect(projectTaskStatus(f.config.githubReadiness!, 8).commands.at(-1)?.sessionId).toBe(actors.implementer.sessionId);
});

it('retires a stale pending receipt without generating a timeline event', () => {
  const state = pendingPublicationState('pending-result');
  f.setState(state);
  f.pull.head.sha = previousSha;
  const settings = readinessForIssue(f.config.githubReadiness!, 8);
  expect(f.run(() => retirePublications(settings, 8))).toBe(true);
  expect(f.state().requests[0].publication?.status).toBe('superseded');
  expect(f.run(() => retirePublications(settings, 8))).toBe(false);
  expect(f.issues.get(8)!.body).toBe(canonicalText);
  expect(f.comments.size).toBe(0);
});

it('keeps missing command identity unknown instead of inventing a session', () => {
  const state = canonicalState();
  state.assignment = null; state.binding = null;
  state.requests = [{ id: 'historical', digest: 'a'.repeat(64), publication: null, command: { verb: 'task-start', issue: 8, alias: 'implementer-8', role: 'implementer', assignmentId: 'missing-history', startedAt: bodyTime, finishedAt: bodyTime, exit: 0 } }];
  f.setState(state);
  expect(projectTaskStatus(f.config.githubReadiness!, 8).commands[0]).toMatchObject({ sessionId: null, pr: null, head: null, exit: 0 });
});
