import { blockGithubExec } from '../fixtures/ci/github-exec-guard.js';
import { beforeEach, expect, it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { stringify } from 'yaml';
import { operationalScenario, readOperationalValues } from '../fixtures/operational-config-fixture.js';
import { loadConfig } from '../../src/config/config-file.js';
import { runCli } from '../../src/cli/cli.js';

beforeEach(() => { blockGithubExec(); });
it('loads missing tracked bindings from the file driver and reports sources without inventing absent values', async () => {
  const s = operationalScenario();
  s.config.supervisor = {};
  delete s.config.deliveryAuthority!.threadId;
  delete s.config.tasks.maxActive;
  s.config.scheduling = { command: ['t3'], alias: '[test]', threads: {}, schedules: {} };
  writeFileSync(s.file, stringify(s.config));
  writeFileSync(s.store, stringify({ 'supervisor.threadId': 'active-supervisor', 'scheduling.threads': { coordinator: 'replacement' } }));
  expect(loadConfig(s.file).scheduling!.threads.coordinator).toBe('replacement');
  const output: string[] = [];
  await runCli(['config', 'show', '--config', s.file, '--format', 'json'], text => output.push(text));
  const rows = readOperationalValues(output[0]);
  expect(rows.some(row => row.key === 'supervisor.threadId')).toBe(false);
  expect(JSON.parse(output[0]) as unknown).toHaveProperty(['legacyOverlay', 'status'], 'migration-required');
  expect(rows.some(row => row.key === 'deliveryAuthority.threadId' || row.key === 'tasks.maxActive')).toBe(false);
});
