import { createHash } from 'node:crypto';
import { publishReadiness } from '../../src/pr/publication.js';
import { expect, it, vi } from 'vitest';
import { fixtureBot, githubFixture } from '../fixtures/github-fixture.js';
import { withGithubApp } from '../../src/github/accounting.js';
import { observeCheckedPr, observePublication } from '../../src/pr/candidate-observation.js';
import { readinessForIssue } from '../../src/pr/observation.js';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));

it('requires a single owning issue for App handoff while YAML alone preserves gh publishing', () => {
  const f = githubFixture();
  const bot = { appId: 123, installationId: 456, privateKeyRef: 'env:FIXTURE_KEY' };
  f.config.githubIdentity = { bot };
  const settings = readinessForIssue({ ...f.config.githubReadiness!, installation: f.config }, 8);
  expect(observePublication(settings, 17).pull.number).toBe(17);
  const legacy = { ...settings, installation: undefined };
  expect(observePublication(legacy, 17).pull.number).toBe(17);
  expect(observeCheckedPr(legacy, 17).pull.number).toBe(17);
  Object.assign(f.pull, { body: null });
  expect(() => withGithubApp(fixtureBot, () => observeCheckedPr(settings, 17))).toThrow('Closes #8');
  f.pull.body = '## Summary\n\nCloses #8\n';
  expect(withGithubApp(fixtureBot, () => observeCheckedPr(settings, 17)).pull.body).toContain('Closes #8');
  f.pull.body += 'Closes #11\n';
  expect(observePublication(settings, 17).pull.body).toContain('Closes #11');
  expect(() => withGithubApp(fixtureBot, () => observePublication(settings, 17))).toThrow('one owning issue');
  f.pull.body = 'Closes #11\n';
  expect(() => withGithubApp(fixtureBot, () => observePublication(settings, 17))).toThrow('Closes #8');
});

it.each(['CLOSES: #11', 'Also fixes other/project#8', 'Resolves https://github.com/maddevsio/i247/issues/11'])('refuses a conflicting rendered App directive before PATCH: %s', note => {
  const f = githubFixture();
  const settings = readinessForIssue(f.config.githubReadiness!, 8);
  const body = '## Summary\n\nCloses #8\n';
  f.pull.body = body;
  const prose = { text: `${body}\n## Notes\n\n${note}\n`, expectedBodyHash: createHash('sha256').update(body).digest('hex') };
  expect(() => withGithubApp(fixtureBot, () => publishReadiness(settings, 17, f.pull.head.sha, prose))).toThrow('one owning issue');
  expect(f.calls.some(call => call.patch)).toBe(false);
  expect(f.pull.body).toBe(body);
});
