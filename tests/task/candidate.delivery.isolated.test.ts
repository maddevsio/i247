import { expect, it, vi } from 'vitest';
import { taskCandidate } from '../../src/task/candidate.js';
import { projectTaskStatus } from '../../src/task/status.js';
import { renderTask } from '../../src/task/render-task-status.js';
import * as inventory from '../../src/bootstrap/handover.js';
import { readinessForIssue } from '../../src/pr/observation.js';
import * as githubFixtures from '../fixtures/github-fixture.js';
import { deliveryWorkflowFixture } from '../fixtures/config-fixture.js';
import { readWorkflow } from '../../src/config/workflow.js';
import { candidateSha, previousSha } from '../fixtures/fixture.js';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));

const context = { project: 'example', config: 'i247.yaml' };

it('uses recorded merge-result CI only for the matching completed delivery', () => {
  const f = githubFixtures.githubFixture();
  const config = readinessForIssue(f.config.githubReadiness!, 8);
  const state = f.state();
  const at = githubFixtures.bodyTime;
  state.progress = { sha: candidateSha, requirementsHash: state.requirements.hash, at, reason: 'Reported work', next: 'Review', trigger: 'Decision', evidence: [f.pull.html_url], slices: [] };
  f.setState(state);
  const status = projectTaskStatus(config, 8);
  status.decisions = [];
  const project = () => taskCandidate(config, status, f.config);
  status.nativeState = 'closed';
  f.pull.merged = true;
  const merge = 'd'.repeat(40);
  Object.assign(f.pull, { merge_commit_sha: merge });
  status.delivery = { pr: 17, sha: candidateSha, at: githubFixtures.bodyTime };
  f.ciSpy.mockClear();
  expect(project().summary).toBe('delivered aaaaaaa');
  const evidence = {
    pr: 17, head: candidateSha, expectedBase: previousSha, actualParent: previousSha, testedMerge: 'e'.repeat(40),
    mergeCommit: merge, testedTree: candidateSha, actualTree: candidateSha, status: 'matched' as const, warning: null,
    at: githubFixtures.bodyTime, ci: { run: 123, attempt: 2 },
  };
  status.deliveryVerification = evidence;
  const result = project();
  expect(result.delivered?.ci).toEqual({ run: 123, attempt: 2 });
  expect(renderTask(result, context, result.ci)).toContain('summary: delivered aaaaaaa · CI ✅');
  expect(inventory.renderHandover({ kind: 'handover', project: 'example', installationState: { status: 'unknown', next: 'state status' }, tasks: [{ ...result, candidate: result.pull, pendingPublications: [] }], operatingRules: [], next: 'Use recorded actions' })).toContain(result.summary);
  for (const mismatch of [{ head: previousSha }, { pr: 18 }, { actualParent: candidateSha }, { actualTree: previousSha }, { mergeCommit: previousSha }]) {
    status.deliveryVerification = { ...evidence, ...mismatch };
    expect(project().delivered?.ci).toBeUndefined();
  }
  f.config.workflow = deliveryWorkflowFixture();
  config.workflow = readWorkflow(f.config, f.config);
  status.deliveryVerification = { ...evidence, status: 'mismatch', warning: 'Delivered tree differs' };
  const mismatch = project();
  expect(mismatch.next).toBe('Report the delivery verification warning to the coordinator');
  expect(mismatch.summary).toContain('Delivered tree differs');
  expect(mismatch.summary).not.toContain('CI ✅');
  expect(f.ciSpy).not.toHaveBeenCalled();
  status.nativeState = 'open';
  expect(project().delivered).toBeUndefined();
  expect(f.ciSpy).toHaveBeenCalled();
});
