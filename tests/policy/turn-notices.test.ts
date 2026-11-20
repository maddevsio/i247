import { deliveryWorkflowFixture } from '../fixtures/config-fixture.js';
import { applicationScenario } from '../fixtures/configuration/config-application.js';
import { consumeDeliveryConfiguration } from '../../src/delivery/delivery-config-consumption.js';
import { afterEach, expect, it, vi } from 'vitest';
import { policyNotices } from '../../src/policy/turn-notices.js';
import { withQuietProgress } from '../../src/platform/command-progress.js';
import { selectedCliInput as cliInput } from '../fixtures/input/selected-cli.js';
import * as configFile from '../../src/config/config-file.js';
import { configuration } from '../fixtures/fixture.js';
import * as contextOwner from '../../src/policy/config-application-context.js';

afterEach(vi.restoreAllMocks);

it('prints current matching policy notices on stderr and preserves stdout', () => {
  const config = configuration();
  config.workflow = deliveryWorkflowFixture();
  vi.spyOn(configFile, 'loadConfig').mockReturnValue(config);
  const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  const stdout = vi.fn<(text: string) => void>();
  for (const args of [[], ['--config', 'fixture'], ['--config', 'fixture', '--role', 'coordinator']]) {
    policyNotices(cliInput(['briefing', ...args], stdout));
  }
  withQuietProgress(true, () => policyNotices(cliInput(['board', '--config', 'fixture'], stdout)));
  policyNotices(cliInput(['board', '--quiet', '--config', 'fixture'], stdout));
  policyNotices(cliInput(['task-assign', '--config', 'fixture'], stdout));
  policyNotices(cliInput(['board'], stdout));
  policyNotices(cliInput(['board', '--config', 'fixture'], stdout, false, 'missing'));
  expect(stderr).not.toHaveBeenCalled();
  for (const command of ['board', 'task-assign']) {
    policyNotices(cliInput([command, '--config', 'fixture', '--role', 'coordinator'], stdout));
    expect(stderr.mock.calls.map(call => call[0]).join('')).toContain('delivery-batching:');
    expect(stderr.mock.calls.map(call => call[0]).join('')).toContain('host-load-launch:');
    stderr.mockClear();
  }
  vi.mocked(configFile.loadConfig).mockImplementationOnce(() => { throw new Error('unavailable'); });
  policyNotices(cliInput(['board', '--config', 'fixture'], stdout));
  expect(stderr).not.toHaveBeenCalled();
  policyNotices(cliInput(['ci-status', '--config', 'fixture'], stdout));
  expect(stderr).toHaveBeenCalledWith(expect.stringContaining('ci-dispatch-before-wait:'));
  stderr.mockClear();
  config.delivery = { ...config.delivery, freshness: 'merge-result', batch: { max: 7 } };
  policyNotices(cliInput(['board', '--config', 'fixture'], stdout));
  expect(stderr.mock.calls.map(call => call[0]).join('')).toContain('up to 7');
  expect(stdout).not.toHaveBeenCalled();
});

it('repairs relevant delivery consumer context without turning a notice into adoption', () => {
  const s = applicationScenario();
  const adopted = consumeDeliveryConfiguration(s.config, 'example');
  s.config.delivery.strategy = 'batch';
  vi.spyOn(configFile, 'loadConfig').mockReturnValue(s.config);
  const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  policyNotices(cliInput(['board', '--config', s.file, '--role', 'coordinator'], () => {}));
  const lines = stderr.mock.calls.map(call => call[0]).join('');
  expect(lines).toContain('"serial" -> "batch"');
  expect(lines).toContain(adopted.revision);
  expect(lines).toContain('queue-consumed');
});

it('uses the explicit delivery route for unselected configuration notices without changing other policy audiences', () => {
  const s = applicationScenario();
  s.config.roles.shipper = { ...s.config.roles.coordinator };
  s.config.workflow!.stages.delivery.owner = { roles: ['shipper'] };
  vi.spyOn(configFile, 'loadConfig').mockReturnValue(s.config);
  const context = vi.spyOn(contextOwner, 'configurationContext');
  const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  policyNotices(cliInput(['board', '--config', s.file], () => {}));
  expect(context).toHaveBeenCalledExactlyOnceWith(s.config, 'example', s.file, 'shipper');
  expect(stderr.mock.calls.map(call => call[0]).join('')).toContain('host-load-launch:');
  context.mockClear();
  s.config.workflow!.stages.delivery.owner = { roles: ['shipper', 'coordinator'] };
  policyNotices(cliInput(['board', '--config', s.file], () => {}));
  expect(context).not.toHaveBeenCalled();
});
