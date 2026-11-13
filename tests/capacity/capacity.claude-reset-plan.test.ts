import * as quotaBoundary from '../fixtures/native-quota-fixture.js';
import { expect, it, vi } from 'vitest';
import { writeFileSync } from 'node:fs';
import * as https from 'node:https';
import { runCli } from '../../src/cli/cli.js';
import { configuration } from '../fixtures/fixture.js';
import * as github from '../../src/github/github-process.js';
import * as graphql from '../../src/github/github-graphql.js';
import { throttleSchema } from '../../src/throttle/throttle-schema.js';

it.each(['usable', 'reserve', 'missing', 'malformed'])('carries native Claude grants through capacity into the weekly reset plan: %s', async kind => {
  vi.spyOn(github, 'githubCore').mockReturnValue(null);
  vi.spyOn(graphql, 'githubGraphqlQuota').mockReturnValue(null);
  const post = vi.spyOn(https, 'request').mockImplementation(() => { throw new Error('Observation must never consume a reset'); });
  const config = configuration();
  config.projects.example.capacity.throttle = throttleSchema.parse({ providers: { claude: {
    onThreshold: ['reset', 'narrow'], keepResets: 1,
    windows: [{ windowMinutes: 10080, thresholds: [
      { id: 'weekly', belowPercent: 2, recoverPercent: 5, strategy: 'narrow', maxImplementers: 1 },
    ] }],
  } } });
  const count = kind === 'usable' ? 3 : 1;
  const bank = kind === 'missing' ? undefined : kind === 'malformed' ? { eligible: 'unknown' } : {
    eligible: true, next_grant_id: 'weekly_gift', grants: [{ id: 'weekly_gift', resets_left: count,
      usable_now: true, paused: false, clears: ['seven_day'], starts_at: null, ends_at: '2026-12-01T00:00:00Z' }],
  };
  quotaBoundary.nativeState.httpReply.body = JSON.stringify({ seven_day: { utilization: 99, resets_at: quotaBoundary.reset }, cedar_ember: bank });
  const path = quotaBoundary.nativeState.directory + '/config.json'; writeFileSync(path, JSON.stringify(config));
  const outputs: string[] = [];
  for (const format of ['json', 'text']) {
    await runCli(['capacity', '--config', path, '--project', 'example', '--role', 'coordinator', '--session', 'observer', '--format', format], value => outputs.push(value));
  }
  const result = JSON.parse(outputs[0]);
  const quota = result.products.find((product: { product: string }) => product.product === 'claude').quota;
  const known = kind === 'usable' || kind === 'reserve';
  expect(quota.resets).toEqual(known ? { available_count: count, expires_at: ['2026-12-01T00:00:00.000Z'] } : null);
  expect(result.throttling.example.reasons).toEqual([expect.objectContaining({ bucket: 'claude/10080', remaining: 1,
    below: 2, freshness: 'fresh', bankedResets: known ? count : null, strategy: kind === 'usable' ? 'reset' : 'narrow' })]);
  expect(outputs[1]).toContain('claude available');
  expect(outputs[1]).toContain(`resets: ${known ? count : 'unknown'}`);
  expect(outputs[1].includes('reset planned')).toBe(kind === 'usable');
  expect(outputs.join('\n')).not.toMatch(/PRIVATE|weekly_gift/);
  expect(quotaBoundary.nativeState.get.mock.calls.every(call => call[0] === 'https://api.anthropic.com/api/oauth/usage?cedar_ember=1&skip_spend=1')).toBe(true);
  expect(post).not.toHaveBeenCalled();
});
