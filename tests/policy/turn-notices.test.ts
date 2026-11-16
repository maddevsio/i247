import { afterEach, expect, it, vi } from 'vitest';
import { policyNotices } from '../../src/policy/turn-notices.js';
import { withQuietProgress } from '../../src/platform/command-progress.js';
import { cliInput } from '../../src/cli/cli-input.js';
import * as configFile from '../../src/config/config-file.js';
import { configuration } from '../fixtures/fixture.js';

afterEach(vi.restoreAllMocks);

it('prints current matching policy notices on stderr and preserves stdout', () => {
  const config = configuration();
  vi.spyOn(configFile, 'loadConfig').mockReturnValue(config);
  const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  const stdout = vi.fn();
  for (const args of [[], ['--config', 'fixture'], ['--config', 'fixture', '--project', 'example', '--role', 'coordinator']]) {
    policyNotices(cliInput(['briefing', ...args], stdout));
  }
  withQuietProgress(true, () => policyNotices(cliInput(['board', '--config', 'fixture', '--project', 'example'], stdout)));
  policyNotices(cliInput(['board', '--quiet', '--config', 'fixture', '--project', 'example'], stdout));
  policyNotices(cliInput(['task-assign', '--config', 'fixture', '--project', 'example'], stdout));
  policyNotices(cliInput(['board'], stdout));
  policyNotices(cliInput(['board', '--config', 'fixture'], stdout));
  policyNotices(cliInput(['board', '--config', 'fixture', '--project', 'missing'], stdout));
  expect(stderr).not.toHaveBeenCalled();
  for (const command of ['board', 'task-assign']) {
    policyNotices(cliInput([command, '--config', 'fixture', '--project', 'example', '--role', 'coordinator'], stdout));
    expect(stderr.mock.calls.map(call => call[0]).join('')).toContain('delivery-batching:');
    expect(stderr.mock.calls.map(call => call[0]).join('')).toContain('host-load-launch:');
    stderr.mockClear();
  }
  vi.mocked(configFile.loadConfig).mockImplementationOnce(() => { throw new Error('unavailable'); });
  policyNotices(cliInput(['board', '--config', 'fixture', '--project', 'example'], stdout));
  expect(stderr).not.toHaveBeenCalled();
  policyNotices(cliInput(['ci-status', '--config', 'fixture', '--project', 'example'], stdout));
  expect(stderr).toHaveBeenCalledWith(expect.stringContaining('ci-dispatch-before-wait:'));
  stderr.mockClear();
  config.projects.example.delivery = { ...config.projects.example.delivery, freshness: 'merge-result', batch: { max: 7 } };
  policyNotices(cliInput(['board', '--config', 'fixture', '--project', 'example'], stdout));
  expect(stderr.mock.calls.map(call => call[0]).join('')).toContain('up to 7');
  expect(stdout).not.toHaveBeenCalled();
});
