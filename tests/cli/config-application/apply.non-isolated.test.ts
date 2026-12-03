import { afterEach, expect, it, vi } from 'vitest';
import { z } from 'zod';
import * as fs from 'node:fs';
import * as driver from '../../../src/schedules/schedule-driver.js';
import { applicationScenario } from '../../fixtures/configuration/config-application.js';
import { consumeDeliveryConfiguration } from '../../../src/delivery/delivery-config-consumption.js';
import * as applicationState from '../../../src/config/config-application-store.js';
import { selectedCliInput as cliInput } from '../../fixtures/input/selected-cli.js';
import { runConfigCli } from '../../../src/cli/config-cli.js';
import { loadConfig, withConfigSnapshot } from '../../../src/config/config-file.js';
import { coreStore } from '../../../src/config/state/core-store.js';
import { registerBinding, sessionBindingKey } from '../../../src/config/state/bindings.js';
import { scheduleStatus } from '../../../src/schedules/schedule-observations.js';
import { schedulePair } from '../../fixtures/schedule-fixture.js';

const topologyDiagnosticSchema = z.looseObject({
  affectedSessions: z.array(z.unknown()),
  adoption: z.object({ consumers: z.array(z.object({ consumer: z.string(), status: z.string() })) }),
});
const scheduleProcedureSchema = z.looseObject({ modelInput: z.string().nullish(), steps: z.array(z.string()).nullish() });
const scheduleDiagnosticSchema = z.looseObject({
  schedules: z.looseObject({ schedules: z.array(z.looseObject({ procedure: scheduleProcedureSchema })) }),
});

afterEach(vi.restoreAllMocks);

it('reports real BEFORE/AFTER consistently and preserves direct next-load and active snapshots', () => {
  const s = applicationScenario();
  s.config.roles.shipper = { ...s.config.roles.coordinator, permissions: ['github.update', 'delivery.execute'] };
  s.config.topology.actors = { ...s.config.topology.actors, shipper: { placement: 'standalone' } };
  s.config.workflow!.stages.delivery.owner = { roles: ['shipper'] };
  s.config.scheduling!.threads.shipper = 'delivery-thread';
  delete s.config.notifications; s.persist();
  expect(s.config.notifications).toBeUndefined();
  const send = vi.fn<ReturnType<typeof driver.t3CliDriver>['send']>(); vi.spyOn(driver, 't3CliDriver').mockReturnValue({ send });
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
  expect(send.mock.calls[0][0]).toMatchObject({ role: 'shipper', threadId: 'delivery-thread', message: expect.stringContaining('"serial" -> "batch"') as unknown });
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
  expect(() => runConfigCli(cliInput(['config', 'apply', '--config', s.file], () => {}))).toThrow('requires');
  s.config.roles.coordinator.permissions = []; s.persist();
  expect(() => s.apply()).toThrow();
});

it('renders human readiness and restart diagnostics without disclosing executable argv', () => {
  const s = applicationScenario();
  vi.spyOn(driver, 't3CliDriver').mockReturnValue({ send: vi.fn() });
  let text = '';
  const args = ['config', 'apply', '--config', s.file, '--role', 'coordinator', '--session', 'actual'];
  runConfigCli(cliInput(args, value => { text += value; }, true));
  expect(text).toContain('unknown -> "serial"');
  expect(text).toContain('ready-for-next-invocation');
  runConfigCli(cliInput([...args, '--key', 'scheduling.command'], value => { text = value; }, true));
  expect(text).toContain('Schedule loop restart required.');
  expect(text).not.toContain('fake-t3');
  expect(() => runConfigCli(cliInput(args, () => {}, true, 'absent'))).toThrow('Unknown project');
});

it('recognizes direct next-load adoption before apply without inventing a change announcement', () => {
  const s = applicationScenario();
  const send = vi.fn<ReturnType<typeof driver.t3CliDriver>['send']>(); vi.spyOn(driver, 't3CliDriver').mockReturnValue({ send });
  consumeDeliveryConfiguration(s.config, 'example');
  s.config.delivery.strategy = 'batch'; s.persist();
  const adopted = consumeDeliveryConfiguration(loadConfig(s.file), 'example');
  expect(s.apply()).toMatchObject({ revision: adopted.revision, change: { oldEffective: 'batch', newDesired: 'batch' }, announcement: { status: 'not-required' }, queueConsumption: { status: 'observed' } });
  let text = '';
  runConfigCli(cliInput(['config', 'apply', '--config', s.file, '--role', 'coordinator', '--session', 'actual'], value => { text += value; }, true));
  expect(text).toContain('config-revision');
  expect(send).not.toHaveBeenCalled();
});

it('exposes actual affected sessions through config apply and status while preserving active snapshots and STOP', () => {
  const s = applicationScenario();
  s.config.topology.actors = Object.fromEntries(Object.keys(s.config.roles).map(role => [role, {
    placement: role === 'implementer' ? 'delegate' : 'standalone', ...(role === 'implementer' ? { parent: 'coordinator' } : {}),
  }]));
  s.config.topology.entrypoint = 'supervisor'; s.persist();
  registerBinding(s.config, 'coordinator', 'configured-thread', 'Observed parent');
  registerBinding(s.config, sessionBindingKey('implementer', 'worker', '749'), 'worker', 'Observed host receipt', {
    kind: 'delegate', role: 'implementer', task: '749', parentRole: 'coordinator', parentThreadId: 'configured-thread',
  });
  const store = coreStore(s.config);
  store.update((state, save) => { state!.stop = { active: true, source: 'OWNER STOP' }; state!.pending = [{ id: 'loan', source: 'Guard', obligation: 'return' }]; save(state!); });
  withConfigSnapshot(() => {
    const active = loadConfig(s.file);
    s.config.topology.actors = { ...s.config.topology.actors, implementer: { placement: 'standalone' } }; s.persist();
    expect(loadConfig(s.file).topology.actors!.implementer.placement).toBe('delegate');
    expect(active.topology.actors!.implementer.placement).toBe('delegate');
  });
  const before = store.read(), result = topologyDiagnosticSchema.parse(s.apply(['--key', 'topology']));
  expect(result).toMatchObject({ applicationStatus: 'pending', restartRequired: false, sessionReplacementRequired: true,
    affectedSessions: expect.arrayContaining([expect.objectContaining({ threadId: 'worker', role: 'implementer', action: 'reconcile-placement' })]) as unknown });
  let text = '';
  runConfigCli(cliInput(['config', 'status', '--config', s.file, '--format', 'json'], value => { text += value; }, true));
  expect(JSON.parse(text) as unknown).toHaveProperty('sessionTransitions', result.affectedSessions);
  const after = store.read();
  expect(after).toMatchObject({ bindings: before!.bindings, stop: before!.stop, pending: before!.pending, recovery: before!.recovery });
  expect(result.adoption.consumers.find(row => row.consumer === 'role-sessions')?.status).toBe('unknown');
  runConfigCli(cliInput(['config', 'apply', '--key', 'topology', '--config', s.file, '--role', 'coordinator', '--session', 'actual'],
    value => { text = value; }, true));
  expect(text).toContain('Config apply: topology · pending');
  expect(text).toContain('(worker): reconcile-placement');
});

it('exposes the same schedule inventory and backend plans through config reads/apply without scheduler side effects', () => {
  const s = applicationScenario();
  s.config.scheduling!.schedules = schedulePair('coordinator', ['supervisor'], 'changed');
  s.config.context.entry = 'AGENTS.md'; s.persist();
  const send = vi.fn<ReturnType<typeof driver.t3CliDriver>['send']>(); vi.spyOn(driver, 't3CliDriver').mockReturnValue({ send });
  coreStore(s.config).update((state, save) => {
    state!.stop = { active: true, source: 'OWNER STOP' };
    state!.pending = [{ id: 'outstanding', source: 'Actual receipt', obligation: 'Preserve loan' }]; save(state!);
  });
  const before = coreStore(s.config).read(), selected = loadConfig(s.file), expected = scheduleStatus(selected);
  const read = (command: string) => {
    let text = '';
    runConfigCli(cliInput(['config', command, '--config', s.file, '--format', 'json'], value => { text += value; }, true));
    return JSON.parse(text) as unknown;
  };
  for (const command of ['show', 'status']) expect(read(command)).toHaveProperty('schedules', expected);
  const result = scheduleDiagnosticSchema.parse(s.apply(['--key', 'scheduling']));
  expect(result).toMatchObject({ restartRequired: true, applicationStatus: 'pending', schedules: expected });
  expect(result.schedules.schedules[0].procedure.modelInput).toContain('AGENTS.md');
  expect(result.schedules.schedules[1].procedure.steps?.join(' ')).toContain('existing i247 schedule run/loop');
  const after = coreStore(s.config).read();
  expect(after!.schedules).toEqual(before!.schedules);
  expect(after).toMatchObject({ stop: before!.stop, pending: before!.pending, bindings: before!.bindings });
  expect(send).not.toHaveBeenCalled();
  withConfigSnapshot(() => {
    const active = loadConfig(s.file);
    s.config.scheduling!.schedules.wakeup.timing = { kind: 'interval', intervalSeconds: 120 }; s.persist();
    expect(scheduleStatus(loadConfig(s.file))).toEqual(scheduleStatus(active));
    expect(active.scheduling!.schedules.wakeup.timing).toEqual({ kind: 'interval', intervalSeconds: 60 });
  });
});
