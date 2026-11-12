import { args, assign, data, review, run, verbState } from './task-verb-fixture.js';
import { expect, it, vi } from 'vitest';
import * as configFile from '../src/config-file.js';
import { runCli } from '../src/cli.js';

it('keeps delivery JSON on stdout and streams phase timings to stderr before completion', () => {
  run('task-result', { pr: 17, summary: 'Done' });
  assign(); review();
  verbState.f.pull.draft = false;
  vi.spyOn(configFile, 'loadConfig').mockReturnValue(verbState.f.config);
  const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  const command = [...args];
  command[5] = data.actors.coordinator.role;
  command[7] = data.actors.coordinator.sessionId;
  const stdout = vi.fn((text: string) => {
    expect(stderr.mock.calls.at(-1)![0]).toMatch(/^deliver: total /);
    expect(JSON.parse(text)).toMatchObject({ merged: true, closed: true, head: data.candidateSha });
  });
  verbState.f.afterWrite(() => {
    expect(stderr.mock.calls[0][0]).toBe('deliver: observe started\n');
    expect(stdout).not.toHaveBeenCalled();
  });
  runCli([...command, '--pr', '17', '--format', 'json', 'deliver'], stdout);
  expect(stdout).toHaveBeenCalledOnce();
  const starts = stderr.mock.calls.map(call => String(call[0])).filter(line => line.endsWith(' started\n'));
  expect(starts).toEqual(['observe', 'readiness', 'merge', 'branch-cleanup', 'issue-close', 'issue-label', 'delivery-record', 'base-labels', 'dependents'].map(name => `deliver: ${name} started\n`));
  stderr.mockRestore();
});
