import { execFileSync } from 'node:child_process';
import { beforeEach, expect, it, vi } from 'vitest';
import { runCli } from '../src/cli.js';
import { renderTask } from '../src/output/task-status.js';
import { projectTaskStatus } from '../src/task-status.js';
import { runTaskVerb } from '../src/task-verbs.js';
import * as githubFixtures from './github-fixture.js';
import { actors, candidateSha, previousSha, nativeCiEvidence } from './fixture.js';
vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
let f: ReturnType<typeof githubFixtures.githubFixture>;
const context = { project: 'sample', config: 'examples/factory.yaml' };
const verb = (command: string, fields = {}, actor = actors.implementer) => runTaskVerb(f.config, actor, { command, projectId: 'sample', issue: 8, ...fields });
beforeEach(() => { vi.mocked(execFileSync).mockReset(); f = githubFixtures.githubFixture(); f.config.projects.sample.githubReadiness!.taskDefaults!.outcomes.push({ id: 'REVIEW', meaning: 'Review', source: 'review', next: 'Review', requiredForDelivery: true }); });
it('renders the current-cycle start receipt while keeping JSON facts unchanged and respecting stronger phases', () => {
  verb('task-start');
  const status = projectTaskStatus(f.config.projects.sample.githubReadiness!, 8);
  const original = structuredClone(status);
  expect(renderTask(status, context)).toContain(`phase: ⏳ in progress — started ${status.execution!.startedAt}`);
  expect(renderTask(status, context)).not.toContain('execution unverified');
  expect(status).toEqual(original);
  status.execution!.next = null;
  expect(renderTask(status, context)).toContain('in progress');
  status.phase = 'Closed — native GitHub issue';
  expect(renderTask(status, context)).not.toContain('in progress');
});
it('observes the reported exact revision only for text and renders all CI outcomes without claiming missing observations green', () => {
  verb('task-result', { pr: 17, summary: 'Done' });
  const status = projectTaskStatus(f.config.projects.sample.githubReadiness!, 8);
  for (const [state, icon] of [['success', '✅'], ['failure', '❌'], ['pending', '⏳'], ['cancelled', '❌ cancelled'], ['no-run', '❔ no run'], ['stale', '❔ stale'], ['unavailable', '❔ unavailable']] as const) {
    expect(renderTask(status, context, { ...nativeCiEvidence(), status: state })).toContain(`CI ${icon}`);
  }
  const output: string[] = [];
  f.ciSpy.mockClear();
  const args = ['task-status', '--config', context.config, '--project', 'sample', '--issue', '8'];
  runCli([...args, '--format', 'json'], value => output.push(value));
  expect(f.ciSpy).not.toHaveBeenCalled();
  runCli(args, value => output.push(value));
  expect(f.ciSpy).toHaveBeenCalledWith(expect.anything(), { sha: candidateSha });
  expect(output[1]).toContain('CI ✅');
  expect(JSON.parse(output[0])).not.toHaveProperty('ci');
});
it.each(['review', 'decide'])('refuses %s before a result or for a stale result without recording a decision or publishing', command => {
  verb('task-assign', { targetRole: 'reviewer', targetSession: actors.reviewer.sessionId }, actors.coordinator);
  const review = () => verb(command, { pr: 17, verdict: 'approve', notes: 'Checked' }, actors.reviewer);
  for (const stale of ['missing', 'sha', 'requirements']) {
    if (stale !== 'missing') {
      const state = f.state();
      state.progress = { sha: stale === 'sha' ? previousSha : candidateSha, requirementsHash: 'b'.repeat(64), at: state.updatedAt, reason: 'Done', next: 'Review', trigger: 'Reply', evidence: [], slices: [] };
      f.setState(state);
    }
    const before = f.state();
    expect(review).toThrow(`no task-result for ${candidateSha}; wait for the implementer`);
    expect(f.state()).toEqual(before);
  }
});
