import * as githubFixtures from '../fixtures/github-fixture.js';
import { writeFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { runCli } from '../../src/cli/cli.js';
import { runTaskVerb } from '../../src/task/task-verbs.js';
import { testConfigFile } from '../fixtures/config-file.js';
import { actors, candidateSha } from '../fixtures/fixture.js';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));

it('observes the live candidate CI in task-status JSON and text', async () => {
  const fixture = githubFixtures.githubFixture();
  fixture.config.githubReadiness!.taskDefaults!.outcomes.push({ id: 'REVIEW', meaning: 'Review', source: 'review', next: 'Review', requiredForDelivery: true });
  runTaskVerb(fixture.config, actors.implementer, { command: 'task-impl', projectId: 'example', issue: 8, pr: 17, summary: 'Done' });
  const { path } = testConfigFile();
  writeFileSync(path, JSON.stringify(fixture.config));
  const output: string[] = [];
  fixture.ciSpy.mockClear();
  const args = ['task-status', '--config', path, '--issue', '8'];
  await runCli([...args, '--format', 'json'], value => output.push(value));
  expect(fixture.ciSpy).toHaveBeenCalledTimes(1);
  await runCli(args, value => output.push(value));
  expect(fixture.ciSpy).toHaveBeenCalledWith(expect.anything(), { sha: candidateSha, pr: '17' });
  expect(output[1]).toContain('CI ✅');
  expect(JSON.parse(output[0]) as unknown).toHaveProperty(['ci', 'status'], 'success');
});
