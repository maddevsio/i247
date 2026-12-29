import './mocks.js';
import { randomUUID } from 'node:crypto';
import * as processes from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { mockQuotaHttp } from '../../fixtures/quota-fixture.js';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import * as nativeQuota from '../../../src/capacity/native.js';
import { check, directory, fixture, github } from './fixture.js';

vi.mock('node:child_process', { spy: true });
vi.mock('node:https', { spy: true });

const defaultService = 'Claude Code-credentials';
const customService = 'Claude Code-credentials-0873cca0';

it.each([
  { name: 'default item', service: defaultService, reads: 2, requests: 1, reason: 'quota_observed' },
  { name: 'custom item', service: customService, reads: 2, requests: 1, reason: 'quota_observed' },
  { name: 'missing custom item', service: customService, reads: 1, requests: 0, reason: 'credentials_unavailable' },
  { name: 'rotated custom token', service: customService, reads: 2, requests: 1, reason: 'credential_changed' },
  { name: 'unusable file', service: defaultService, reads: 0, requests: 0, reason: 'credentials_unavailable' },
  { name: 'usable file', service: defaultService, reads: 0, requests: 1, reason: 'quota_observed' },
])('checks Claude bindings on Darwin with $name', async scenario => {
  const token = randomUUID();
  const rotatedToken = randomUUID();
  const collect = nativeQuota.builtinCapacity;
  vi.spyOn(nativeQuota, 'builtinCapacity').mockImplementation(history => collect(history, new Set(['claude'])));
  const config = fixture('claude');
  github(config);
  vi.stubEnv('HOME', directory.path);
  vi.stubEnv('XDG_CACHE_HOME', join(directory.path, 'cache'));
  vi.stubEnv('CLAUDE_CONFIG_DIR', scenario.service === customService ? '/tmp/cafe\u0301' : undefined);
  const credentials = (accessToken: string) => JSON.stringify({ claudeAiOauth: { accessToken } });
  if (scenario.name.endsWith('file')) {
    mkdirSync(join(directory.path, '.claude'));
    writeFileSync(join(directory.path, '.claude', '.credentials.json'),
      scenario.requests ? credentials(token) : 'invalid');
  }
  const security = vi.mocked(processes.execFileSync).mockImplementation(() => {
    if (scenario.name === 'missing custom item') throw new Error('synthetic Keychain error');
    const rotated = scenario.name === 'rotated custom token' && security.mock.calls.length === 2;
    return credentials(rotated ? rotatedToken : token);
  });
  const http = mockQuotaHttp(JSON.stringify({ five_hour: { utilization: 25 } }));
  const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
  Object.defineProperty(process, 'platform', { ...platform, value: 'darwin' });
  let output: string;
  try { output = await check(config, 'json', ['--native']); }
  finally { Object.defineProperty(process, 'platform', platform); }

  expect(security).toHaveBeenCalledTimes(scenario.reads);
  for (const args of security.mock.calls) {
    expect(args).toEqual(['/usr/bin/security',
      ['find-generic-password', '-a', 'claude-code-user', '-s', scenario.service, '-w'],
      expect.objectContaining({ timeout: 3000, maxBuffer: 65536 })]);
  }
  expect(http.get).toHaveBeenCalledTimes(scenario.requests);
  expect(output).not.toContain(token);
  expect(output).not.toContain(rotatedToken);
  expect(output).not.toContain('synthetic Keychain error');
  const quota = scenario.reason === 'quota_observed'
    ? { reason: 'quota_observed', remainingPercent: 75 }
    : { reason: 'quota_unavailable', detail: scenario.reason };
  const report: unknown = JSON.parse(output);
  expect(report).toMatchObject({ bindings: expect.arrayContaining([
    expect.objectContaining({ kind: 'profile', catalogStatus: 'unknown' }),
    expect.objectContaining({ kind: 'quota', ...quota }),
  ]) as unknown });
});
