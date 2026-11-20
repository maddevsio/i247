import * as ownerGithubUpdateFixture from '../fixtures/github-update-fixture.js';
import { expect, it } from 'vitest';
import * as ownerGithubUpdate from '../../src/task/github-update.js';

it('preserves result and stable operation when source preflight/readback is uncertain', () => {
  let reads = 0;
  ownerGithubUpdateFixture.updateState.f.hook((endpoint, patch) => { if (endpoint.endsWith('/issues/8') && !patch && ++reads === 2) ownerGithubUpdateFixture.updateState.f.issues.get(8)!.body += 'Concurrent edit'; });
  expect(() => ownerGithubUpdateFixture.update(ownerGithubUpdateFixture.result())).toThrow('Canonical write failed or uncertain');
  ownerGithubUpdateFixture.updateState.f.hook(); ownerGithubUpdateFixture.updateState.f.setState(ownerGithubUpdateFixture.canonicalState()); reads = 0;
  ownerGithubUpdateFixture.updateState.f.hook((endpoint, patch) => { if (endpoint.endsWith('/issues/8') && !patch && ++reads === 3) ownerGithubUpdateFixture.updateState.f.issues.get(8)!.body += 'Human concurrent change'; });
  expect(() => ownerGithubUpdateFixture.update(ownerGithubUpdateFixture.result())).toThrow('Canonical write failed or uncertain');
  ownerGithubUpdateFixture.updateState.f.hook(); ownerGithubUpdateFixture.updateState.f.setState(ownerGithubUpdateFixture.canonicalState());
  let once = true;
  ownerGithubUpdateFixture.updateState.f.afterWrite(endpoint => { if (!(once && endpoint.endsWith('/issues/8'))) {
    return;
  }

  once = false; ownerGithubUpdateFixture.updateState.f.issues.get(8)!.body += 'Concurrent human note'; });
  expect(() => ownerGithubUpdateFixture.update(ownerGithubUpdateFixture.result())).toThrow(/requestId=own-result/);
  expect(ownerGithubUpdateFixture.updateState.f.state().requests.some(r => r.id === 'own-result')).toBe(true);
});

it('rejects reused requests with different payloads and unknown/recursive/foreign-tool retry receipts', () => {
  const input = ownerGithubUpdateFixture.result(); ownerGithubUpdateFixture.update(input);
  expect(() => ownerGithubUpdateFixture.update({ ...input, progress: { ...input.progress, reason: 'different' } })).toThrow('different actor or payload');
  expect(() => ownerGithubUpdateFixture.update({ projectId: 'example', issue: 8, requestId: 'absent', action: 'retry' })).toThrow('Unknown/legacy');
  expect(() => ownerGithubUpdateFixture.decide({ projectId: 'example', issue: 8, requestId: input.requestId, action: 'retry' })).toThrow('Unknown/legacy');
  const state = ownerGithubUpdateFixture.updateState.f.state(); state.requests[0].operation = '{"action":"retry"}'; ownerGithubUpdateFixture.updateState.f.setState(state);
  expect(() => ownerGithubUpdateFixture.update({ projectId: 'example', issue: 8, requestId: input.requestId, action: 'retry' })).toThrow('recursive');
  const old = ownerGithubUpdateFixture.updateState.f.state(); old.requests[0].operation = undefined; old.requests[0].tool = undefined; ownerGithubUpdateFixture.updateState.f.setState(old);
  expect(ownerGithubUpdateFixture.update(input).status).toBe('published');
  expect(ownerGithubUpdateFixture.updateState.f.state().requests[0].operation).toBeDefined();
  expect(() => ownerGithubUpdate.updateGithubTask(ownerGithubUpdateFixture.updateState.f.config, ownerGithubUpdateFixture.actors.implementer, { ...input, projectId: 'missing' })).toThrow('no GitHub BODY');
  expect(() => ownerGithubUpdateFixture.update({ projectId: 'missing', issue: 8, requestId: 'absent', action: 'retry' })).toThrow('no GitHub BODY');
});
