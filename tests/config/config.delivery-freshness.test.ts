import { expect, it } from 'vitest';
import { parseConfig } from '../../src/config/config.js';
import { configuration } from '../fixtures/fixture.js';

it('defaults to merge-result and carries the selected strategy into the forge contract', () => {
  const config = configuration();
  delete config.projects.example.delivery;
  expect(parseConfig(config).projects.example.githubReadiness!.delivery).toEqual({ freshness: 'merge-result' });
  config.projects.example.delivery = { freshness: 'head-contains-base' };
  expect(parseConfig(config).projects.example.githubReadiness!.delivery).toEqual({ freshness: 'head-contains-base' });
  Object.assign(config.projects.example.delivery, { freshness: 'unverified' });
  expect(() => parseConfig(config)).toThrow();
});
