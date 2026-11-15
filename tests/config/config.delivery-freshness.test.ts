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

it('validates the documented batch size and serial compatibility switch', () => {
  const config = configuration();
  config.projects.example.delivery = { freshness: 'merge-result', batch: {} as { max: number } };
  expect(parseConfig(config).projects.example.delivery!.batch!.max).toBe(3);
  for (const max of [1, 3, 20]) {
    config.projects.example.delivery.batch = { max };
    expect(parseConfig(config).projects.example.delivery!.batch!.max).toBe(max);
  }
  for (const max of [0, -1, 1.5, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    config.projects.example.delivery.batch = { max };
    expect(() => parseConfig(config)).toThrow();
  }
});
