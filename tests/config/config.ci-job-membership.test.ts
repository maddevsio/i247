import { expect, it } from 'vitest';
import { parseConfig } from '../../src/config/config.js';
import { configuration } from '../fixtures/config-fixture.js';

it('accepts reordered CI names and retains a single declaration', () => {
  const config = configuration();
  config.githubReadiness!.requiredChecks = ['check', 'Lint'];
  config.githubReadiness!.ciSource = { repository: config.githubReadiness!.repository, workflow: 'check.yml', requiredJobs: ['Lint', 'check'] };
  expect(parseConfig(config).githubReadiness!.ciSource!.requiredJobs).toEqual(['Lint', 'check']);
  delete config.githubReadiness!.ciSource;
  expect(parseConfig(config).githubReadiness!.requiredChecks).toEqual(['check', 'Lint']);
  delete config.githubReadiness;
  expect(parseConfig(config).githubReadiness).toBeUndefined();
});

it.each([
  [['check', 'Lint'], ['check', 'lint'], 'requiredChecks only ["Lint"]; requiredJobs only ["lint"]'],
  [['check'], ['check', 'Lint'], 'requiredChecks only []; requiredJobs only ["Lint"]'],
])('names differing case-sensitive CI declarations locally: %s / %s', (checks, jobs, diagnostic) => {
  const config = configuration();
  config.githubReadiness!.requiredChecks = checks;
  config.githubReadiness!.ciSource = { repository: config.githubReadiness!.repository, workflow: 'check.yml', requiredJobs: jobs };
  expect(() => parseConfig(config)).toThrow(diagnostic);
});
