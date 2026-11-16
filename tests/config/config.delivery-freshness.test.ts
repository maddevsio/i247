import { expect, it } from 'vitest';
import { parseConfig } from '../../src/config/config.js';
import { configuration } from '../fixtures/fixture.js';

it('defaults to merge-result and carries the selected strategy into the forge contract', () => {
  const config = configuration();
  config.projects.example.delivery = { ...config.projects.example.delivery, freshness: 'merge-result' };
  expect(parseConfig(config).projects.example.githubReadiness!.delivery).toEqual({ freshness: 'merge-result' });
  config.projects.example.delivery = { ...config.projects.example.delivery, freshness: 'head-contains-base' };
  expect(parseConfig(config).projects.example.githubReadiness!.delivery).toEqual({ freshness: 'head-contains-base' });
  Object.assign(config.projects.example.delivery, { freshness: 'unverified' });
  expect(() => parseConfig(config)).toThrow();
});

it('accepts batch bounds, supplies max 3, and rejects invalid sizes', () => {
  const config = configuration();
  Object.assign(config.projects.example, { delivery: { batch: {} } });
  expect(parseConfig(config).projects.example.delivery).toMatchObject({ freshness: 'merge-result', batch: { max: 3 } });
  for (const max of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    Object.assign(config.projects.example, { delivery: { batch: { max } } });
    expect(() => parseConfig(config)).toThrow();
  }
  config.projects.example.delivery = { ...config.projects.example.delivery, freshness: 'merge-result', batch: { max: 1 } };
  expect(parseConfig(config).projects.example.githubReadiness!.delivery.batch!.max).toBe(1);
});
