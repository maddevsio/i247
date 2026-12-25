import { join } from 'node:path';
import { writeFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, vi } from 'vitest';
import { runCli } from '../../../src/cli/cli.js';
import { githubExec } from '../../../src/github/process.js';
import { isReadOnlyCapacity } from '../../../src/capacity/observation-mode.js';
import { adeCapacity } from '../../../src/capacity/ade-snapshot.js';
import { observeCodexAccount } from '../../../src/capacity/codex-account.js';
import { failedQuota } from '../../../src/capacity/quota.js';
import { taskFieldsDriver } from '../../../src/task-fields/driver.js';
import { configuration } from '../../fixtures/config-fixture.js';
import { temporaryDirectory } from '../../fixtures/temp-directory.js';
import { configuredLabels } from '../../../src/bootstrap/config-labels.js';


export const sha = 'a'.repeat(40);
export const trunk = { name: 'trunk', target: { oid: sha } };
export const dev = { name: 'dev', target: { oid: sha } };
export const priority = { id: 'priority', options: [{ id: 'urgent', name: 'Urgent' }] };
export let directory: ReturnType<typeof temporaryDirectory>;
let exitCode: typeof process.exitCode;

beforeEach(() => {
  directory = temporaryDirectory('config-bindings-');
  exitCode = process.exitCode;
  process.exitCode = 0;
  vi.mocked(observeCodexAccount).mockResolvedValue({ status: 'confirmed', reason: 'profile_available', models: ['model'], catalogComplete: true });
  providerQuotas(failedQuota('timeout'), failedQuota('credential_changed'));
  vi.spyOn(taskFieldsDriver(), 'catalog').mockReturnValue({ field: priority, types: [] });
});

afterEach(() => {
  process.exitCode = exitCode;
  directory.remove();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

export function providerQuotas(codex: ReturnType<typeof failedQuota>, claude: ReturnType<typeof failedQuota>) {
  vi.mocked(adeCapacity).mockImplementation(async () => {
    expect(isReadOnlyCapacity()).toBe(true);
    return {
    status: 'available', source: 'builtin', reason: null, observed_at: null, freshness: 'fresh', cached: false,
    products: [{ product: 'codex', quota: codex }, { product: 'claude', quota: claude }],
    };
  });
}

export function fixture(provider = 'codex') {
  const config = configuration();
  config.profiles = { chosen: { provider, model: 'model' } };
  Object.values(config.roles).forEach(role => {
    role.profile = 'chosen';
    delete role.candidates;
  });
  config.priorities = [{ name: 'critical', option: 'Urgent' }];
  return config;
}

export function github(config: ReturnType<typeof fixture>, branch: typeof dev | null = dev, labels = [...configuredLabels(config).keys()], fallback: typeof trunk | null = trunk) {
  vi.mocked(githubExec).mockImplementation((_command, args) => {
    if (args[1] === 'graphql') return JSON.stringify({ data: { repository: { defaultBranchRef: branch, fallback } } });
    expect(args).toEqual(['api', expect.stringMatching(/\/labels\?per_page=100&page=1$/)]);
    return JSON.stringify(labels.map(name => ({ name })));
  });
}

export async function check(config: ReturnType<typeof fixture> | string, format = 'json', selectors: string[] = []) {
  const path = join(directory.path, 'config.yaml');
  writeFileSync(path, typeof config === 'string' ? config : JSON.stringify(config));
  const output: string[] = [];
  await runCli(['config', 'check', '--bindings', '--config', path, '--format', format, ...selectors], chunk => output.push(chunk));
  return output.join('');
}
