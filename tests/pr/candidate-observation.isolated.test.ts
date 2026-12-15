import { expect, it, vi } from 'vitest';
import { fixtureBot, githubFixture } from '../fixtures/github-fixture.js';
import { withGithubApp } from '../../src/github/accounting.js';
import { observeCheckedPr, observePublication } from '../../src/pr/candidate-observation.js';
import { readinessForIssue } from '../../src/pr/observation.js';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));

it('requires a single owning issue for App writes and refuses a conflicting linked issue for gh', () => {
  const f = githubFixture();
  const bot = { appId: 123, installationId: 456, privateKeyRef: 'env:FIXTURE_KEY' };
  f.config.githubIdentity = { bot };
  const settings = readinessForIssue({ ...f.config.githubReadiness!, installation: f.config }, 8);
  expect(observePublication(settings, 17).pull.number).toBe(17);
  Object.assign(f.pull, { body: null });
  expect(() => withGithubApp(fixtureBot, () => observeCheckedPr(settings, 17))).toThrow('Closes #8');
  f.pull.body = '## Summary\n\nCloses #8\n';
  expect(withGithubApp(fixtureBot, () => observeCheckedPr(settings, 17)).pull.body).toContain('Closes #8');
  f.pull.body += 'Closes #11\n';
  expect(() => observePublication(settings, 17)).toThrow('one owning issue');
  f.pull.body = 'Closes #11\n';
  expect(() => observePublication(settings, 17)).toThrow('Closes #8');
});
