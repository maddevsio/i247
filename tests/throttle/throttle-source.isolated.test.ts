import { expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import { throttleSource } from '../../src/throttle/throttle-source.js';
import { throttlePolicy, throttleSnapshot } from '../fixtures/throttle-fixture.js';

vi.mock('node:fs', async original => ({ ...await original<object>() }));

it('uses collector-owned opaque bindings and strips private or corrupt history', () => {
  const policy = throttlePolicy();
  const snapshot = throttleSnapshot();
  const read = vi.spyOn(fs, 'readFileSync');
  read.mockReturnValue(JSON.stringify({ binding: 'a'.repeat(64), token: 'PRIVATE' }));
  expect(throttleSource(policy, snapshot)).toEqual(['codex:' + 'a'.repeat(64)]);
  expect(JSON.stringify(throttleSource(policy, snapshot))).not.toContain('PRIVATE');
  for (const binding of ['PRIVATE', 42, null]) {
    read.mockReturnValue(JSON.stringify({ binding }));
    expect(throttleSource(policy, snapshot)).toEqual(['codex:unbound']);
  }
  read.mockReturnValue('{'); expect(throttleSource(policy, snapshot)).toEqual(['codex:unbound']);
  snapshot.products[0].quota.reason = 'credential_changed';
  expect(throttleSource(policy, snapshot)).toEqual(['codex:changed']);
  snapshot.products = []; read.mockReturnValue('{}');
  vi.stubEnv('HOME', process.env.XDG_CACHE_HOME);
  vi.stubEnv('XDG_CACHE_HOME', 'relative');
  expect(throttleSource(policy, snapshot)).toEqual(['codex:unbound']);
  expect(read).toHaveBeenLastCalledWith(expect.stringContaining('/.cache/i247/capacity/codex.json'), 'utf8');
  snapshot.source = 'command'; expect(throttleSource(policy, snapshot)).toEqual(['external']);
  vi.restoreAllMocks(); vi.unstubAllEnvs();
});
