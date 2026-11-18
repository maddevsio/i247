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

it('names differing case-sensitive CI declarations locally', () => {
  const config = configuration();
  config.githubReadiness!.requiredChecks = ['check', 'Lint'];
  config.githubReadiness!.ciSource = { repository: config.githubReadiness!.repository, workflow: 'check.yml', requiredJobs: ['check', 'lint'] };
  expect(() => parseConfig(config)).toThrow('requiredChecks only ["Lint"]; requiredJobs only ["lint"]');
});
