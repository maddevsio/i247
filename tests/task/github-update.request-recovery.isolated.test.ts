import * as ownerGithubUpdateFixture from '../fixtures/github-update-fixture.js';
import { afterIssueFactsSaved } from '../fixtures/github-update/issue-installation.js';
import { expect, it } from 'vitest';
import * as ownerGithubUpdate from '../../src/task/github-update.js';

it('refuses a concurrent task description change before retaining or publishing the result', () => {
  const f = ownerGithubUpdateFixture.updateState.f;
  const issue = f.issues.get(8)!;
  let reads = 0;
  f.hook((endpoint, patch) => {
    if (endpoint.endsWith('/issues/8') && !patch && ++reads === 2) issue.body += '\nConcurrent authored edit.';
  });
  expect(() => ownerGithubUpdateFixture.update(ownerGithubUpdateFixture.result())).toThrow('Issue changed before write');
  expect(issue.body).toContain('Concurrent authored edit.');
  expect(f.state().requests).toEqual([]);
  expect(f.comments.get(8)).toBeUndefined();
});

it('retries the original result after an interrupted response from managed state persistence', () => {
  const f = ownerGithubUpdateFixture.updateState.f;
  const input = ownerGithubUpdateFixture.result();
  const save = afterIssueFactsSaved(() => { throw new Error('Controlled interruption after state save'); });
  expect(() => ownerGithubUpdateFixture.update(input)).toThrow(/requestId=own-result/);
  save.mockRestore();
  expect(f.state().requests).toMatchObject([{ id: 'own-result', command: { finishedAt: null } }]);
  expect(f.comments.get(8)).toBeUndefined();
  expect(ownerGithubUpdateFixture.update(input)).toMatchObject({ status: 'published' });
  expect(f.comments.get(8)).toHaveLength(1);
});

it('rejects conflicting request IDs and refuses retries without a typed admission receipt', () => {
  const input = ownerGithubUpdateFixture.result();
  ownerGithubUpdateFixture.update(input);
  const retry = { projectId: 'example', issue: 8, requestId: input.requestId, action: 'retry' };
  expect(() => ownerGithubUpdateFixture.update({ ...input, progress: { ...input.progress, reason: 'different' } })).toThrow('different actor or payload');
  expect(() => ownerGithubUpdateFixture.update({ ...retry, requestId: 'absent' })).toThrow('No retry receipt');
  expect(() => ownerGithubUpdateFixture.decide(retry)).toThrow('No retry receipt');
  const f = ownerGithubUpdateFixture.updateState.f;
  const state = f.state();
  delete state.requests[0].mutation;
  f.setState(state);
  expect(() => ownerGithubUpdateFixture.update(retry)).toThrow('No authorized operation retained');
  expect(() => ownerGithubUpdate.updateGithubTask(f.config, ownerGithubUpdateFixture.actors.implementer, { ...input, projectId: 'missing' })).toThrow('no GitHub readiness');
  expect(() => ownerGithubUpdateFixture.update({ ...retry, projectId: 'missing' })).toThrow('no GitHub readiness');
});
