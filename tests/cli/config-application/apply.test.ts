import { afterEach, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as driver from '../../../src/schedules/schedule-driver.js';
import { applicationScenario } from '../../fixtures/configuration/config-application.js';
import { consumeDeliveryConfiguration } from '../../../src/delivery/delivery-config-consumption.js';
import * as applicationState from '../../../src/config/config-application-store.js';
import { cliInput } from '../../../src/cli/cli-input.js';
import { runConfigCli } from '../../../src/cli/config-cli.js';
import { loadConfig, withConfigSnapshot } from '../../../src/config/config-file.js';

afterEach(vi.restoreAllMocks);

it('reports real BEFORE/AFTER consistently and preserves direct next-load and active snapshots', () => {
  const s = applicationScenario();
  delete s.config.notifications; s.persist();
  expect(s.config.notifications).toBeUndefined();
  const send = vi.fn(); vi.spyOn(driver, 't3CliDriver').mockReturnValue({ send });
  const a = consumeDeliveryConfiguration(s.config, 'example');
  withConfigSnapshot(() => {
    const active = loadConfig(s.file);
    s.config.delivery.strategy = 'batch'; s.persist();
    expect(loadConfig(s.file).delivery.strategy).toBe('serial');
    expect(active.delivery.strategy).toBe('serial');
  });
  expect(loadConfig(s.file).delivery.strategy).toBe('batch');
  const b = s.apply();
  expect(b).toMatchObject({ change: { oldEffective: 'serial', newDesired: 'batch', applicationStatus: 'ready-for-next-invocation' }, queueConsumption: { latestRevision: a.revision, status: 'pending' }, announcement: { status: 'queued' } });
  expect(send.mock.calls[0][0]).toMatchObject({ role: 'coordinator', threadId: 'configured-thread', message: expect.stringContaining('"serial" -> "batch"') });
  expect(send.mock.calls[0][0].message).toContain(b.revision);
  s.apply(); expect(send).toHaveBeenCalledTimes(1);
  const adopted = consumeDeliveryConfiguration(loadConfig(s.file), 'example');
  expect(adopted).toMatchObject({ revision: b.revision, mode: 'batch', batchMax: 3 });
  expect(s.apply().queueConsumption.status).toBe('observed');
  expect(send).toHaveBeenCalledTimes(1);
});

it('keeps first unknown honest, invalid input state intact, and diagnostic values redacted', () => {
  const s = applicationScenario();
  vi.spyOn(driver, 't3CliDriver').mockReturnValue({ send: vi.fn() });
  expect(s.apply().change.baselineStatus).toBe('unknown');
  const store = applicationState.applicationStore(s.config); const before = store.read();
  fs.writeFileSync(s.file, 'invalid: [');
  expect(() => s.apply()).toThrow(); expect(store.read()).toEqual(before);
  s.persist();
  const diagnostic = s.apply(['--key', 'scheduling.command']);
  expect(diagnostic).toMatchObject({ oldEffective: null, newDesired: '[redacted]', restartRequired: true, applicationStatus: 'pending' });
  expect(JSON.stringify(diagnostic)).not.toContain('fake-t3');
  expect(store.read()).toEqual(before);
  expect(s.apply(['--key', 'capacity.secret'])).toMatchObject({ applicationStatus: 'unknown' });
  expect(() => s.apply(['--value', 'secret'])).toThrow('no --value');
  expect(() => runConfigCli(cliInput(['config', 'apply', '--project', 'example', '--config', s.file], () => {}))).toThrow('requires');
  s.config.roles.coordinator.permissions = []; s.persist();
  expect(() => s.apply()).toThrow();
});

it('renders human readiness and restart diagnostics without disclosing executable argv', () => {
  const s = applicationScenario();
  vi.spyOn(driver, 't3CliDriver').mockReturnValue({ send: vi.fn() });
  let text = '';
  const args = ['config', 'apply', '--config', s.file, '--project', 'example', '--role', 'coordinator', '--session', 'actual'];
  runConfigCli(cliInput(args, value => { text += value; }, true));
  expect(text).toContain('unknown -> "serial"');
  expect(text).toContain('ready-for-next-invocation');
  runConfigCli(cliInput([...args, '--key', 'scheduling.command'], value => { text = value; }, true));
  expect(text).toContain('restartRequired');
  expect(text).not.toContain('fake-t3');
  expect(() => runConfigCli(cliInput(args.map(value => value === 'example' ? 'absent' : value), () => {}, true))).toThrow('Unknown project');
});

it('recognizes direct next-load adoption before apply without inventing a change announcement', () => {
  const s = applicationScenario();
  const send = vi.fn(); vi.spyOn(driver, 't3CliDriver').mockReturnValue({ send });
  consumeDeliveryConfiguration(s.config, 'example');
  s.config.delivery.strategy = 'batch'; s.persist();
  const adopted = consumeDeliveryConfiguration(loadConfig(s.file), 'example');
  expect(s.apply()).toMatchObject({ revision: adopted.revision, change: { oldEffective: 'batch', newDesired: 'batch' }, announcement: { status: 'not-required' }, queueConsumption: { status: 'observed' } });
  let text = '';
  runConfigCli(cliInput(['config', 'apply', '--config', s.file, '--project', 'example', '--role', 'coordinator', '--session', 'actual'], value => { text += value; }, true));
  expect(text).toContain('config-revision');
  expect(send).not.toHaveBeenCalled();
});
