import { orcaScheduleFixture } from '../../fixtures/runtime/orca-schedule-fixture.js';
import { runCli } from '../../../src/cli/cli.js';
import { registerBinding } from '../../../src/config/state/bindings.js';
import { chmodSync, writeFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';

it('pins scheduled admission to the verified CLI despite a PATH shadow and refuses a stale pin', async () => {
  const { config, store, timer, commands, apply, admit } = await orcaScheduleFixture();
  const pin = process.env.ORCA_CLI_COMMAND!;
  const shadow = config.root + '/orca-ide';
  writeFileSync(shadow, '#!/bin/sh\nexit 73\n');
  chmodSync(shadow, 0o700);
  await apply();
  expect(timer.precheck.command).toContain(`ORCA_CLI_COMMAND='${pin}' '/opt/i247/bin/i247' 'schedule' 'admit'`);
  vi.stubEnv('PATH', `${config.root}:${process.env.PATH}`);
  await admit();
  const calls = commands.length;
  vi.stubEnv('ORCA_CLI_COMMAND', undefined);
  await expect(admit()).rejects.toThrow('requires its absolute ORCA_CLI_COMMAND pin');
  vi.stubEnv('ORCA_CLI_COMMAND', 'orca-ide');
  await expect(admit()).rejects.toThrow('exact ORCA_CLI_COMMAND pin');
  vi.stubEnv('ORCA_CLI_COMMAND', pin + '.removed');
  await expect(admit()).rejects.toThrow('exact ORCA_CLI_COMMAND pin');
  expect(commands).toHaveLength(calls);
  vi.stubEnv('ORCA_CLI_COMMAND', pin);
  const precheck = timer.precheck.command;
  timer.precheck.command = `ORCA_CLI_COMMAND='${shadow}'`;
  await expect(admit()).rejects.toThrow('timer or destination changed');
  timer.precheck.command = precheck;
  store.update((state, save) => {
    state!.schedules!['["orca","trial","timer-id"]'].orcaCli = shadow;
    save(state!);
  });
  await expect(admit()).rejects.toThrow('differs from the verified apply receipt');
});

it('refuses unavailable installation state and unverified native create and edit readbacks', async () => {
  const fixture = await orcaScheduleFixture();
  const { file, store, config, timer, faults, apply, admit, output, setRuns } = fixture;
  await expect(runCli(['schedule', 'admit', '--config', file], output)).rejects.toThrow('schedule ID');
  store.update((state, save) => { state!.recovery.hold = true; save(state!); });
  await expect(apply()).rejects.toThrow('selected initialized installation');
  store.update((state, save) => { state!.recovery.hold = false; save(state!); });
  vi.stubEnv('I247_INVOKED_LAUNCHER', 'relative');
  await expect(apply()).rejects.toThrow('installed i247 launcher');
  vi.stubEnv('I247_INVOKED_LAUNCHER', '/opt/i247/bin/i247');
  faults.loseCreate = true;
  await expect(apply()).rejects.toThrow('disabled create could not be verified');
  faults.loseCreate = false;
  faults.driftOnEnable = true;
  await expect(apply()).rejects.toThrow('enable readback differs');
  faults.driftOnEnable = false;
  timer.timezone = 'UTC';
  faults.badShow = true;
  await expect(admit()).rejects.toThrow('different ID');
  faults.badShow = false;
  setRuns([{ id: 'wrong', automationId: 'wrong', status: 'running', trigger: 'scheduled',
    scheduledFor: null, chatSessionId: null }]);
  await expect(admit()).rejects.toThrow('different automation ID');
  registerBinding(config, 'supervisor', 'replacement', 'observed');
  await expect(admit()).rejects.toThrow('current Orca role binding');
  registerBinding(config, 'coordinator', 'new-owner', 'observed');
  store.update((state, save) => { state!.bindings.coordinator.status = 'stale'; save(state!); });
  await expect(admit()).rejects.toThrow('verified schedule owner');
});
