import { seedScopedPrAssociation } from '../fixtures/delivery/scoped-pr-association.js';
import { expect, it, vi } from 'vitest';
import { dispatchCi } from '../../src/ci/queue-ci.js';
import { resolveLabelConfiguration } from '../../src/config/cooperative-labels.js';
import * as native from '../../src/github/native.js';
import { requireCooperativePr } from '../../src/pr/cooperative-pr.js';
import { candidateSha, nativeCiEvidence } from '../fixtures/fixture.js';
import { githubFixture } from '../fixtures/github-fixture.js';

it('guards explicit PR and CI dispatch selectors with live route and local current-cycle evidence', () => {
  const f = githubFixture('test-spy');
  const config = f.config;
  const labels = resolveLabelConfiguration({ ...config.policy, labelPrefix: 'alpha:' }, config.githubReadiness, config.tasks, config.priorities);
  config.policy = labels.policy;
  config.githubReadiness = labels.readiness;
  const issue = f.issues.get(8)!;
  issue.labels = ['alpha:ready', 'alpha:i247-active'].map(name => ({ name }));
  const respond = vi.mocked(native.githubNativeExec).getMockImplementation()!;
  vi.mocked(native.githubNativeExec).mockImplementation((command, args, options) => {
    if (String(args?.[1]).includes('/issues/8/labels?')) return JSON.stringify(issue.labels);
    return respond(command, args, options);
  });
  f.pull.body = 'Closes #8\nCloses #11';
  expect(() => requireCooperativePr(config, 17, 8)).toThrow('exactly one owning issue');
  f.pull.body = 'Closes #8';
  expect(() => requireCooperativePr(config, 17, 8)).toThrow('local PR creation or publication evidence');
  seedScopedPrAssociation(f);
  expect(() => requireCooperativePr(config, 17, 8)).not.toThrow();
  issue.labels = [{ name: 'alpha:ready' }];
  expect(() => requireCooperativePr(config, 17, 8)).toThrow('missing its active routing marker');
  issue.labels.push({ name: 'alpha:i247-active' });
  f.clearFacts(8);
  expect(() => requireCooperativePr(config, 17, 8)).toThrow('requires active local assignment evidence');
  issue.labels.push({ name: 'beta:ready' });
  expect(() => dispatchCi(config, config.id, 17, candidateSha, f.pull.head.ref, nativeCiEvidence())).toThrow('alpha:, beta:');
  expect(f.calls.every(call => !call.patch)).toBe(true);
});
