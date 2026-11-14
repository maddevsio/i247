vi.mock('node:child_process', async importOriginal => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return { ...actual, spawnSync: vi.fn(), execFileSync: vi.fn() };
});
import * as processes from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, vi, type MockInstance } from 'vitest';
import * as githubProcess from '../../src/github/github-process.js';
import * as graphql from '../../src/github/github-graphql.js';
import { configuration } from './fixture.js';

export const observed = '2026-11-10T12:00:00Z';
export function external() {
  return { schema_version: 1, kind: 'agent_capacity_snapshot', advisory: true, generated_at: observed,
    local_cli: [{ product: 'codex', account: { token: 'PRIVATE_ACCOUNT' }, quota: {
      status: 'available', reason: null, source: 'codex.app_server.account_rate_limits_read', observed_at: observed,
      ordinary_usage_allowed: null, freshness: 'live', pools: [{ id: 'PRIVATE_POOL', windows: [{
        label: 'PRIVATE_LABEL', window_minutes: 300, used_percent: 30, remaining_percent: 70,
        resets_at: '2026-11-10T14:00:00Z', state: 'open',
      }] }],
    } }], errors: [{ reason: 'PRIVATE_ERROR' }], token: 'PRIVATE_TOKEN' };
}
export let directory: string;

export let config: ReturnType<typeof configuration>;

export let execute: MockInstance<typeof processes.spawnSync>;

beforeEach(() => {
  vi.spyOn(processes, 'execFileSync').mockReturnValue(JSON.stringify({ total_count: 0, workflow_runs: [] }));
  vi.spyOn(githubProcess, 'githubCore').mockReturnValue(null);
  vi.spyOn(graphql, 'githubGraphqlQuota').mockReturnValue(null);
  directory = mkdtempSync(join(tmpdir(), 'factory-capacity-'));
  config = configuration();
  config.capacitySource = { command: ['capacity-command', '--json'], cwd: directory, cacheFile: join(directory, 'cache.json') };
  execute = vi.spyOn(processes, 'spawnSync').mockReturnValue({ status: 0, stdout: JSON.stringify(external()), stderr: '', pid: 1, output: [], signal: null });
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse(observed));
});

afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); rmSync(directory, { recursive: true, force: true }); });
