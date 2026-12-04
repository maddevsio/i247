import { configuration } from '../fixtures/config-fixture.js';
import * as configFile from '../../src/config/config-file.js';
import { writeFileSync } from 'node:fs';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { afterEach, expect, test, vi } from 'vitest';
import { runCli } from '../../src/cli/cli.ts';
import { commandWaiting } from '../../src/platform/command-progress.ts';
import * as ci from '../../src/cli/cli-ci.ts';
import * as read from '../../src/cli/cli-read.ts';
import { performance } from 'node:perf_hooks';
import * as queue from '../../src/cli/cli-delivery-queue.ts';
import * as runtime from '../../src/cli/cli-runtime.ts';
import * as admission from '../../src/cli/cli-admission.ts';
import * as throttle from '../../src/throttle/throttle-command.ts';

vi.mock('../../src/cli/cli-ci.ts', () => ({ showCliCi: vi.fn(), dispatchCliCi: vi.fn() }));
vi.mock('../../src/cli/cli-read.ts', () => ({ showBoard: vi.fn(), showHandover: vi.fn(), showBriefing: vi.fn(), showCommandHelp: vi.fn() }));
vi.mock('../../src/cli/cli-delivery-queue.ts', () => ({ deliverCliQueue: vi.fn() }));
vi.mock('../../src/cli/cli-runtime.ts', () => ({ runCliRuntime: vi.fn() }));
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

test.each([
  ['board', read.showBoard], ['handover', read.showHandover], ['deliver-queue', queue.deliverCliQueue],
  ['ci-status', ci.showCliCi], ['ci-dispatch', ci.dispatchCliCi], ['harness-install', runtime.runCliRuntime],
] as const)('routes %s through elapsed phases and slow wait heartbeats without changing JSON', async (command, handler) => {
  vi.useFakeTimers();
  vi.spyOn(performance, 'now').mockImplementation(() => Date.now());
  vi.spyOn(admission, 'admitCliWriter').mockImplementation(() => undefined);
  vi.spyOn(throttle, 'withThrottleCommand').mockImplementation((_context, operation) => operation());
  const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  const stdout = vi.fn<(text: string) => void>();
  vi.spyOn(configFile, 'loadConfig').mockReturnValue(configuration());
  const common = ['--config', '/controlled/config.json'];
  const identity = ['--role', 'coordinator', '--session', 'coordinator'];
  let flags;
  if (command === 'harness-install') flags = common.slice(0, 2);
  else if (command === 'ci-status') flags = [...common, '--sha', 'a'.repeat(40)];
  else if (command === 'ci-dispatch') flags = [...common, '--pr', '17', '--sha', 'a'.repeat(40), '--ref', 'feature'];
  else if (['handover', 'deliver-queue'].includes(command)) flags = [...common, ...identity];
  else flags = common;
  vi.mocked(handler).mockImplementation(async context => {
    commandWaiting({ what: 'controlled slow dependency' });
    vi.advanceTimersByTime(20000);
    context.output({ unchanged: true }, () => 'same\n');
  });
  await runCli([command, ...flags, '--format', 'json'], stdout);
  expect(stdout).toHaveBeenLastCalledWith('{\n  "unchanged": true\n}\n');
  expect(stderr).toHaveBeenCalledWith(expect.stringContaining('waited 20.0s'));
  expect(stderr).toHaveBeenCalledWith(expect.stringContaining(`${command}: total 20.0s`));
  stderr.mockClear();
  await runCli([command, ...flags, '--quiet', '--format', 'json'], stdout);
  expect(stderr).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});

test.each(['body', 'startup', 'false'] as const)('preserves quiet progress and JSON results with JSON input (%s)', async mode => {
  vi.useFakeTimers();
  const directory = temporaryDirectory('quiet-json-');
  const path = directory.path + '/request.json';
  vi.spyOn(configFile, 'loadConfig').mockReturnValue(configuration());
  const payload = { config: '/controlled/config.json', format: 'json', ...(mode === 'startup' ? {} : { quiet: mode === 'body' }) };
  writeFileSync(path, JSON.stringify(payload));
  vi.spyOn(throttle, 'withThrottleCommand').mockImplementation((_context, operation) => operation());
  vi.mocked(read.showBoard).mockImplementation(context => {
    commandWaiting({ what: 'controlled observation' });
    vi.advanceTimersByTime(20000);
    context.output({ unchanged: true }, () => 'same\n');
  });
  const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  const stdout = vi.fn<(text: string) => void>();
  try {
    await runCli(['board', '--input', path, ...(mode === 'startup' ? ['--quiet'] : [])], stdout);
    expect(stdout).toHaveBeenCalledWith('{\n  "unchanged": true\n}\n');
    if (mode === 'false') expect(stderr).toHaveBeenCalledWith(expect.stringContaining('waiting on controlled observation'));
    else expect(stderr).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    writeFileSync(path, JSON.stringify({ ...payload, quiet: 'true' }));
    expect(() => runCli(['board', '--input', path], stdout)).toThrow('schema-valid');
  } finally { directory.remove(); }
});
