import { args, data, prepareDeliveryCandidate, verbState } from '../fixtures/task-verb-fixture.js';
import { expect, it, vi } from 'vitest';
import * as configFile from '../../src/config/config-file.js';
import { withGithubCommand } from '../../src/github/github-accounting.js';
import { runCli } from '../../src/cli/cli.js';

it.each(['json', 'text'])('streams i247 deliver phases with unchanged %s stdout', async format => {
  prepareDeliveryCandidate();
  vi.spyOn(configFile, 'loadConfig').mockReturnValue(verbState.f.config);
  const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  const command = [...args];
  command[command.indexOf('--role') + 1] = data.actors.coordinator.role;
  command[command.indexOf('--session') + 1] = data.actors.coordinator.sessionId;
  const stdout = vi.fn((text: string) => {
    expect(stderr.mock.calls[0][0]).toBe('deliver: observe started\n');
    if (format === 'json') expect(JSON.parse(text)).toMatchObject({ merged: true, closed: true, head: data.candidateSha });
    else expect(text).toMatch(/^next: [^\n]+\n$/);
  });
  verbState.f.afterWrite(() => {
    expect(stderr.mock.calls[0][0]).toBe('deliver: observe started\n');
    expect(stdout).not.toHaveBeenCalled();
  });
  await withGithubCommand(() => runCli(['deliver', ...command, '--pr', '17', '--format', format], stdout));
  expect(stdout).toHaveBeenCalledOnce();
  expect(stderr.mock.calls.map(call => String(call[0]))).toContainEqual(expect.stringMatching(/^deliver: total [\d.]+s; calls \d+, writes \d+, points unknown\n$/));
  const starts = stderr.mock.calls.map(call => String(call[0])).filter(line => line.endsWith(' started\n'));
  expect(starts).toEqual(['observe', 'readiness', 'merge', 'issue-close', 'delivery-record', 'issue-label', 'base-labels', 'branch-cleanup', 'dependents'].map(name => `deliver: ${name} started\n`));
  stderr.mockRestore();
});
