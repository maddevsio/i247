import { performance } from 'node:perf_hooks';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { runCli } from '../../src/cli/cli.js';
import * as admission from '../../src/cli/cli-admission.js';
import * as configFile from '../../src/config/config-file.js';
import * as verbs from '../../src/cli/verb-cli.js';
import { throttleScenario, throttleSnapshot } from '../fixtures/throttle-fixture.js';

let scenario: ReturnType<typeof throttleScenario>;
beforeEach(() => {
  vi.useFakeTimers();
  scenario = throttleScenario(40);
  vi.spyOn(configFile, 'loadConfig').mockReturnValue(scenario.config);
  vi.spyOn(admission, 'admitCliWriter').mockImplementation(() => undefined);
});
afterEach(() => { vi.useRealTimers(); scenario.close(); });

it.each([
  ['deliver', false, false], ['deliver', true, false], ['deliver', false, true], ['deliver', true, true],
  ['task-assign', false, false], ['task-assign', true, false], ['task-assign', false, true], ['task-assign', true, true],
] as const)('reports %s throttle preparation with quiet=%s and rejection=%s', async (command, quiet, rejected) => {
  let elapsed = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => elapsed);
  const failure = new Error('capacity unavailable');
  scenario.collect.mockImplementation(() => new Promise((resolve, reject) => {
    setTimeout(() => { if (rejected) reject(failure); else resolve(throttleSnapshot(40)); }, 20000);
  }));
  vi.spyOn(verbs, 'runVerbCommand').mockImplementation((_command, _values, _positionals, write) => { write('{"unchanged":true}\n'); });
  const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  const stdout = vi.fn<(text: string) => void>();
  const meaning = command === 'deliver' ? ['--pr', '17'] : ['--target-role', 'implementer', '--target-session', 'worker'];
  const pending = runCli([command, '--role', 'coordinator', '--session', 'coordinator', '--issue', '8', ...meaning, '--config', '/controlled/config.json', '--format', 'json', ...(quiet ? ['--quiet'] : [])], stdout);
  const result = rejected ? expect(pending).rejects.toBe(failure) : expect(pending).resolves.toBeUndefined();
  expect(stdout).not.toHaveBeenCalled();
  if (!quiet) {
    expect(stderr).toHaveBeenCalledWith(`${command}: throttle preparation started\n`);
    expect(stderr).toHaveBeenCalledWith(expect.stringContaining('waiting on capacity observation for example'));
  }
  elapsed = 20000;
  await vi.advanceTimersByTimeAsync(20000);
  await result;
  if (rejected) expect(stdout).not.toHaveBeenCalled();
  else expect(stdout).toHaveBeenCalledWith('{"unchanged":true}\n');
  if (quiet) expect(stderr).not.toHaveBeenCalled();
  else {
    expect(stderr).toHaveBeenCalledWith(expect.stringContaining('waited 20.0s'));
    expect(stderr).toHaveBeenCalledWith(expect.stringContaining(`${command}: throttle preparation 20.0s${rejected ? ' failed' : ''};`));
  }
  expect(vi.getTimerCount()).toBe(0);
});
