import { expect, it } from 'vitest';
import { parseConfig } from '../../src/config/config.js';
import { deliveryExecution } from '../../src/config/delivery-config.js';
import { configuration } from '../fixtures/fixture.js';

it('defaults to merge-result and carries the selected strategy into the forge contract', () => {
  const config = configuration();
  config.projects.example.delivery = { ...config.projects.example.delivery, freshness: 'merge-result' };
  expect(parseConfig(config).projects.example.githubReadiness!.delivery).toEqual({ freshness: 'merge-result', batch: { max: 3 } });
  config.projects.example.delivery = { ...config.projects.example.delivery, freshness: 'head-contains-base' };
  expect(parseConfig(config).projects.example.githubReadiness!.delivery).toEqual({ freshness: 'head-contains-base', batch: { max: 3 } });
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

it('resolves explicit strategy over the retained batch cap and preserves legacy omission', () => {
  expect(deliveryExecution()).toEqual({ strategy: 'batch', batchMax: 3, configuredMax: 3 });
  expect(deliveryExecution({ batch: { max: 1 } })).toEqual({ strategy: 'serial', batchMax: 1, configuredMax: 1 });
  expect(deliveryExecution({ strategy: 'serial', batch: { max: 3 } })).toEqual({ strategy: 'serial', batchMax: 1, configuredMax: 3 });
  expect(deliveryExecution({ strategy: 'batch', batch: { max: 3 } })).toEqual({ strategy: 'batch', batchMax: 3, configuredMax: 3 });
  expect(deliveryExecution({ strategy: 'batch', batch: { max: 1 } })).toEqual({ strategy: 'serial', batchMax: 1, configuredMax: 1 });
});

it('carries an explicit strategy into the forge contract and rejects invalid values', () => {
  const config = configuration();
  config.projects.example.delivery = { ...config.projects.example.delivery, strategy: 'serial', freshness: 'merge-result', batch: { max: 3 } };
  const parsed = parseConfig(config).projects.example;
  expect(parsed.delivery.strategy).toBe('serial');
  expect(parsed.delivery.batch!.max).toBe(3);
  expect(parsed.githubReadiness!.delivery).toEqual({ freshness: 'merge-result', batch: { max: 3 } });
  Object.assign(config.projects.example.delivery, { strategy: 'parallel' });
  expect(() => parseConfig(config)).toThrow();
});
