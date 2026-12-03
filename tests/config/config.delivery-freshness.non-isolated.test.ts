import { expect, it } from 'vitest';
import { parseConfig } from '../../src/config/config.js';
import { deliveryExecution } from '../../src/config/delivery-config.js';
import { configuration } from '../fixtures/fixture.js';

it('defaults to merge-result and carries the selected strategy into the forge contract', () => {
  const config = configuration();
  config.delivery = { ...config.delivery, freshness: 'merge-result' };
  expect(parseConfig(config).githubReadiness!.delivery).toEqual({ freshness: 'merge-result', batch: { max: 3 } });
  config.delivery = { ...config.delivery, freshness: 'head-contains-base' };
  expect(parseConfig(config).githubReadiness!.delivery).toEqual({ freshness: 'head-contains-base', batch: { max: 3 } });
  config.delivery.carryCiAcrossCleanBaseMerge = true;
  expect(parseConfig(config).githubReadiness!.delivery).toMatchObject({ carryCiAcrossCleanBaseMerge: true });
});

it('accepts batch bounds, supplies max 3, and rejects invalid sizes', () => {
  const config = configuration();
  Object.assign(config, { delivery: { batch: {} } });
  expect(parseConfig(config).delivery).toMatchObject({ freshness: 'merge-result', batch: { max: 3 } });
  for (const max of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    Object.assign(config, { delivery: { batch: { max } } });
    expect(() => parseConfig(config)).toThrow();
  }
  config.delivery = { ...config.delivery, freshness: 'merge-result', batch: { max: 1 } };
  expect(parseConfig(config).githubReadiness!.delivery.batch!.max).toBe(1);
});

it('resolves explicit strategy over the retained batch cap and preserves legacy omission', () => {
  expect(deliveryExecution()).toEqual({ strategy: 'batch', batchMax: 3, configuredMax: 3 });
  expect(deliveryExecution({ batch: { max: 1 } })).toEqual({ strategy: 'serial', batchMax: 1, configuredMax: 1 });
  expect(deliveryExecution({ strategy: 'serial', batch: { max: 3 } })).toEqual({ strategy: 'serial', batchMax: 1, configuredMax: 3 });
  expect(deliveryExecution({ strategy: 'batch', batch: { max: 3 } })).toEqual({ strategy: 'batch', batchMax: 3, configuredMax: 3 });
  expect(deliveryExecution({ strategy: 'batch', batch: { max: 1 } })).toEqual({ strategy: 'serial', batchMax: 1, configuredMax: 1 });
});

it('carries an explicit strategy into the forge contract', () => {
  const config = configuration();
  config.delivery = { ...config.delivery, strategy: 'serial', freshness: 'merge-result', batch: { max: 3 } };
  const parsed = parseConfig(config);
  expect(parsed.delivery.strategy).toBe('serial');
  expect(parsed.delivery.batch!.max).toBe(3);
  expect(parsed.githubReadiness!.delivery).toEqual({ freshness: 'merge-result', batch: { max: 3 } });
});

it.each([
  { field: 'freshness', value: 'unverified' },
  { field: 'strategy', value: 'parallel' },
])('rejects unsupported delivery $field', ({ field, value }) => {
  const config = configuration();
  Object.assign(config.delivery, { [field]: value });
  expect(() => parseConfig(config)).toThrow();
});
