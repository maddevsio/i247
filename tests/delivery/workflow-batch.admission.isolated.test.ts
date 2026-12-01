import { writeFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { stringify } from 'yaml';
import * as ci from '../../src/ci/ci.js';
import { nativeCiEvidence } from '../fixtures/fixture.js';
import { sha, withBatchDelivery, work } from '../fixtures/workflow-implementation/batch-delivery.js';

vi.mock('node:child_process', { spy: true });
vi.mock('../../src/github/github-process.js', { spy: true });

it.each`
  stateChange
  ${'draft'}
  ${'closed'}
`('rejects a PR that becomes $stateChange after fetching the batch prefix', async ({ stateChange }) => {
  await withBatchDelivery(async ({ write, read, merges, closes, stage, deliver }) => {
    const observe = read.getMockImplementation()!;
    read.mockImplementation(endpoint => {
      const response = observe(endpoint);
      if (endpoint.endsWith('/pulls/1') && write.mock.calls.some(([, args]) => args[0] === 'fetch')) {
        return { ...response as object, ...(stateChange === 'draft' ? { draft: true } : { state: 'closed' }) };
      }
      return response;
    });
    await stage();
    await expect(deliver()).resolves.toMatchObject({ status: 'blocked', reason: 'Delivery requires an open, ready PR.' });
    expect({ merges, closes }).toEqual({ merges: [], closes: [] });
    expect(write.mock.calls.map(([, args]) => args.at(-1))).not.toContain(`${work[0].prefix}:refs/heads/main`);
  });
});

it('rejects a head that moved after the final PR observation when Git negotiates the push', async () => {
  await withBatchDelivery(async ({ state, merges, closes, stage, deliver }) => {
    state.headRace = sha('d');
    await stage();
    await expect(deliver()).resolves.toMatchObject({ status: 'blocked' });
    expect(merges).toEqual([]);
    expect(closes).toEqual([]);
    expect(state.ref).toBe('');
  });
});

it.each`
  change
  ${'cap'}
  ${'serial strategy'}
  ${'freshness'}
`('reconciles the attempted prefix after a $change change without landing the remaining batch', async ({ change }) => {
  await withBatchDelivery(async ({ config, path, state, write, merges, closes, stage, deliver }) => {
    state.lostMerge = 1;
    await stage();
    await expect(deliver()).rejects.toThrow('Batch prefix push refused or uncertain');
    if (change === 'cap') config.delivery.batch = { max: 1 };
    else if (change === 'serial strategy') config.delivery.strategy = 'serial';
    else config.delivery.freshness = 'head-contains-base';
    writeFileSync(path, stringify(config));
    vi.mocked(ci.ciSnapshot).mockClear();
    await expect(deliver()).resolves.toMatchObject({ status: 'delivered' });
    expect(merges).toEqual([1]);
    expect(closes).toEqual([871]);
    expect(vi.mocked(ci.ciSnapshot)).not.toHaveBeenCalled();
    expect(write.mock.calls.filter(([, args]) => String(args.at(-1)).endsWith(':refs/heads/main'))).toHaveLength(1);
    expect(state.ref).toBe('');
  });
});

it('rechecks the cap after fetching and uses serial delivery when it was reduced', async () => {
  await withBatchDelivery(async ({ config, path, write, merges, stage, deliver }) => {
    await stage();
    const execute = write.getMockImplementation()!;
    write.mockImplementation((...call) => {
      if (call[1][0] === 'fetch') {
        config.delivery.batch = { max: 2 };
        writeFileSync(path, stringify(config));
      }
      return execute(...call);
    });
    await expect(deliver()).resolves.toEqual({ status: 'delivered', reason: null });
    expect(write.mock.calls.map(([, args]) => args[0])).toEqual(['push', 'workflow', 'fetch', 'push', 'pr', 'issue']);
    expect(merges).toEqual([1]);
  });
});


it('releases a reduced batch without closing a merged PR that has no receipt', async () => {
  await withBatchDelivery(async ({ config, path, state, read, write, closes, stage, deliver }) => {
    vi.mocked(ci.ciSnapshot).mockReturnValueOnce({ ...nativeCiEvidence(), status: 'unavailable' });
    await stage();
    await expect(deliver()).rejects.toThrow('Batch CI unavailable');
    const observe = read.getMockImplementation()!;
    read.mockImplementation(endpoint => endpoint.endsWith('/pulls/1')
      ? { ...observe(endpoint) as object, merged: true, state: 'closed' } : observe(endpoint));
    config.delivery.strategy = 'serial';
    writeFileSync(path, stringify(config));
    write.mockClear();
    await expect(deliver()).resolves.toEqual({ status: 'blocked', reason: 'GitHub reports a merge without a retained T3 delivery receipt.' });
    expect(state.ref).toBe('');
    expect(closes).toEqual([]);
    expect(write.mock.calls.map(([, args]) => args[0])).toEqual(['push']);
  });
});
