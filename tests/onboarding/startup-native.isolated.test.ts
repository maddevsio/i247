import { caller, chatProfile, completeRun, configure, discover, discoveryPrompt, fixture, host, invoke, orca, profile, prompt, recordDiscovery, role, session, startup, startupFromHello, timerId, updateStartupConfig, verifyChatChangeRefusal } from '../fixtures/onboarding/startup-native.js';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { stringify } from 'yaml';
import { expect, it, vi } from 'vitest';
import { loadConfig } from '../../src/config/file.js';
import { coreStore } from '../../src/config/state/core-store.js';
import { registerBinding } from '../../src/config/state/bindings.js';
import { schedulePrecheck } from '../../src/ade/orca/schedule-precheck.js';
import { observeT3ScheduleDestination, writeT3Schedule } from '../../src/ade/t3/observe.js';
import { probe } from '../../src/onboarding/process.js';
import { resumeOwnerStop, setOwnerStop } from '../../src/state/resume.js';
import { VerbRefusal } from '../../src/model/verb-refusal.js';
import type { scheduleStatus } from '../../src/schedules/schedule-observations.js';
import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import { projectedThread } from '../fixtures/runtime/t3-transport.js';

it.each([['t3', 'orca'], ['orca', 't3']] as const)('refuses a %s pin in %s and discloses it when disabled', async (declared, backend) => {
  caller(backend);
  configure(declared);
  expect(await startup()).toMatchObject({ step: 'ade-schedule-mismatch', mismatch: {
    id: 'tick', declaredBackend: declared, selectedADE: backend, audience: [role],
  } });
  expect(await invoke(['startup'], 'text')).toContain('--override-config-ade');
  expect(probe).not.toHaveBeenCalledWith(orca, asymmetric.arrayContaining(['automations']), expect.anything(), expect.anything());
  configure(declared, false);
  const result = await startup();
  expect(result.disabledSchedules).toEqual([{ id: 'tick', backend: declared, audience: [role] }]);
  expect(result.step).not.toBe('ade-schedule-mismatch');
  expect(await invoke(['startup'], 'text')).toContain(`tick: disabled · ${declared}`);
});

it('keeps the verified caller authoritative and allows explicit target fallback', async () => {
  configure('ade');
  caller('t3');
  expect(await startup()).toMatchObject({ selectedADE: 't3', selectedConfig: fixture.path, hostAction: { tool: 't3_thread_launch', role },
    nativeSchedules: [{ id: 'tick', declaredBackend: 'ade', effectiveBackend: 't3' }, { id: 'digest', effectiveBackend: 'i247' }] });
  caller();
  expect(await startup()).toMatchObject({ step: 'ade-caller' });
  expect(await startup('--ade', 't3')).toMatchObject({ planningHost: { backend: 't3', caller: { backend: null } },
    hostAction: { profile } });
  expect(await startup('--ade', 'orca')).toMatchObject({ planningHost: { backend: 'orca', caller: { backend: null } },
    orcaPlan: { retry: asymmetric.stringContaining('--ade orca'), roles: [{ next: asymmetric.stringContaining('automations create') }] } });
});

it.each([['t3', 'orca'], ['orca', 't3']] as const)('projects a %s declaration to %s for one invocation', async (declared, backend) => {
  configure(declared);
  const original = readFileSync(fixture.path, 'utf8');
  expect(await startup('--ade', backend)).toMatchObject({ step: 'ade-schedule-mismatch' });
  const result = await startup('--ade', backend, '--override-config-ade');
  expect(result).toMatchObject({ forcedADE: backend, retry: asymmetric.stringContaining(`--ade ${backend} --override-config-ade`) });
  if (backend === 'orca') expect(result.orcaPlan?.roles[0].next).toContain('--ade orca --override-config-ade');
  else expect(result.hostAction).toMatchObject({ role, profile });
  expect(readFileSync(fixture.path, 'utf8')).toBe(original);
  await expect(startup('--override-config-ade')).rejects.toThrow(VerbRefusal);
});

it('refuses non-transferable work or a foreign binding before suggesting native actions', async () => {
  configure('t3', true, { timing: { kind: 'interval', intervalSeconds: 90 } });
  expect(await startup('--ade', 'orca', '--override-config-ade')).toMatchObject({ step: 'ade-override-conflict',
    checked: asymmetric.stringContaining('Orca RRULE does not support interval multipliers') });
  configure('t3', true, { timing: { kind: 'once', at: '2027-01-01T09:00:00Z' } });
  expect(await startup('--ade', 'orca', '--override-config-ade')).toMatchObject({ step: 'ade-override-conflict',
    checked: asymmetric.stringContaining('Use one standalone audience and a recurring prompt') });
  configure('t3');
  registerBinding(fixture.config, role, 'retained-t3-thread', 'fixture receipt');
  expect(await startup('--ade', 'orca', '--override-config-ade')).toMatchObject({ step: 'ade-binding-conflict',
    checked: asymmetric.stringContaining('bound to t3') });
});

it.each([
  ['ade', undefined, undefined], ['ade', 'default', undefined], ['t3', 'priority', undefined],
  ['ade', undefined, { kind: 'cron', expression: '0 9 * * 1-5', timezone: 'Etc/UTC' }],
  ['ade', undefined, { kind: 'cron', expression: '0 0 31 2 MON', timezone: 'Etc/UTC' }],
  ['ade', undefined, { kind: 'cron', expression: '0 0 29 2 *', timezone: 'Etc/UTC' }],
  ['ade', undefined, { kind: 'rrule', expression: 'freq=weekly;byday=MO,WE;byhour=9;byminute=0', timezone: 'Etc/UTC' }],
] as const)('recovers the same Orca timer for %s at Speed %s with calendar %j', async (backend, serviceTier, timing) => {
  const { flags, override, calendar } = await prepareOrcaTimer(backend, serviceTier, timing);
  await prepareOrcaReceipt(flags, serviceTier, calendar);
  const record = (await startup(...flags)).next;
  expect(record).toContain(`--role ${role} --session '${session}'${override.length ? ' --override-config-ade' : ''} to record the disabled timer`);
  const receipt = await invoke(['schedule', 'apply', '--id', 'tick', '--role', role, '--session', session, ...override], 'text');
  expect(receipt).toContain(`verified Orca workspace timer ${timerId}`);
  expect((await startup(...flags)).next).toContain('enable the verified timer');
  const config = loadConfig(fixture.path);
  host.beforeTimerRead = () => setOwnerStop(config, 'owner-stop:target', 'fixture STOP during the enable readback');
  expect((await startup(...flags)).next).toContain('disabled while STOP');
  host.beforeTimerRead = undefined;
  expect(await startup(...flags)).toMatchObject({ step: 'owner-resume' });
  await expect(invoke(['schedule', 'apply', '--id', 'tick', '--role', role, '--session', session, ...override]))
    .rejects.toThrow('STOP hold');
  expect(host.readback.enabled).toBe(false);
  resumeOwnerStop(config, 'owner-resume:target', 'fixture OWNER resumes before enable');
  Object.assign(host.readback, { enabled: true, nextRunAt: Date.now() + 300_000 });
  host.runs = [completeRun('scheduled'), { ...completeRun('manual'), id: 'working-run' }, ...host.runs];
  expect((await startup(...flags)).orcaPlan?.roles[0]).toMatchObject({ automationId: timerId, runs: [{ id: 'scheduled-run', origin: 'scheduled', sessionId: session }] });
  expect((await startup(...flags)).next).toContain('confirm the enabled timer');
  const text = await invoke(['startup', ...flags], 'text');
  expect(text).toContain(`automation: ${timerId}; tick delivery:`);
  expect(text).toContain(`recurring prompt:\n${prompt}`);
  await invoke(['schedule', 'apply', '--id', 'tick', '--role', role, '--session', session, ...override]);
  caller();
  expect(await invoke(['schedule', 'status'], 'text')).toContain(`orca timer ${timerId}`);
  const status = JSON.parse(await invoke(['schedule', 'status'])) as ReturnType<typeof scheduleStatus>;
  expect(status.schedules).toEqual(asymmetric.arrayContaining([asymmetric.objectContaining({ id: 'tick', effectiveBackend: 'orca', status: 'active',
    observations: [asymmetric.objectContaining({ schedulerId: timerId, contents: { kind: 'prompt', prompt } })] })]));
  expect(probe).not.toHaveBeenCalledWith(orca, asymmetric.arrayContaining(['automations', 'edit', timerId]), expect.anything(), expect.anything());
  host.timers[0].name = 'renamed after receipt';
  const saved = coreStore(config).read();
  const repeated = await startup('--ade', 'orca', ...override);
  expect(repeated).toMatchObject({ step: 'orca-ready', orcaPlan: { roles: [{ automationId: timerId }] } });
  expect(coreStore(config).read()).toEqual(saved);
  await verifyPortableAdmission(override, serviceTier);
  if (backend !== 't3') return;
  configure('t3', true, { timing: { kind: 'interval', intervalSeconds: 90 } });
  const changed = JSON.parse(await invoke(['schedule', 'status'])) as ReturnType<typeof scheduleStatus>;
  expect(changed.schedules.find(row => row.id === 'tick')?.desired.backend).toBe('t3');
  await expect(invoke(['schedule', 'admit', '--id', 'tick'])).rejects.toThrow('skipped by current configuration');
});

async function prepareOrcaTimer(backend: 'ade' | 't3', serviceTier?: string,
  timing?: { kind: string; expression: string; timezone: string }) {
  configure(backend, true, timing ? { timing } : {});
  updateStartupConfig(config => {
    config.profiles.worker = { provider: profile.provider, model: profile.model, effort: profile.effort,
      ...(serviceTier && { options: { serviceTier } }) };
  });
  const override = backend === 't3' ? ['--override-config-ade'] : [];
  const flags = backend === 't3' ? ['--ade', 'orca', ...override] : [];
  caller('orca');
  const prepared = flags.length ? await startup(...flags) : await startupFromHello();
  const next = prepared.orcaPlan?.roles[0].next;
  expect(prepared).toMatchObject({ selectedADE: 'orca', selectedConfig: fixture.path,
    nativeSchedules: [{ id: 'tick', declaredBackend: backend, effectiveBackend: 'orca' }, { id: 'digest', effectiveBackend: 'i247' }] });
  expect(await invoke(['startup', ...flags], 'text')).toContain(`tick: ${backend} → orca`);
  expect(next).toContain('automations create');
  expect(next).toContain(timing?.expression ?? '*/5 * * * *');
  const calendar = timing && { expression: timing.expression.toUpperCase(), timezone: timing.timezone };
  if (calendar) Object.assign(host.readback, { rrule: calendar.expression, timezone: calendar.timezone });
  expect(next).toContain(discover);
  const installation = coreStore(fixture.config).read()!.installation.id;
  host.timers = [{ id: timerId, name: `i247:${installation}:${role}` }];
  recordDiscovery(discoveryPrompt(next!));
  return { flags, override, calendar };
}

it.each([true, false])('leaves a stored Orca cron with no calendar occurrence untouched (enabled: %s)', async enabled => {
  const timezone = 'Etc/UTC';
  const { flags, calendar } = await prepareOrcaTimer('ade', undefined, { kind: 'cron', expression: '0 0 29 2 *', timezone });
  await prepareOrcaReceipt(flags, undefined, calendar);
  const timing = { kind: 'cron', expression: '0 0 31 2 *', timezone };
  configure('ade', true, { timing });
  Object.assign(host.readback, { enabled, nextRunAt: null, rrule: timing.expression });
  const before = structuredClone(host.readback);
  expect((await startup()).next).toContain('no calendar occurrence for 0 0 31 2 *');
  await expectOrcaApplyRefusal(before, 'readback is incomplete');
});

async function prepareOrcaReceipt(flags: string[], serviceTier: string | undefined,
  calendar: { expression: string; timezone: string } | undefined) {
  expect((await startup(...flags)).next).toContain(`Run now once on disabled automation ${timerId}`);
  host.runs = [completeRun('manual')];
  expect((await startup(...flags)).next).toContain('Observed null');
  chatProfile({ model: profile.model, effort: profile.effort, serviceTier: serviceTier === 'priority' ? 'default' : 'priority' });
  expect((await startup(...flags)).next).toContain('Persist the configured profile');
  chatProfile({ model: profile.model, effort: profile.effort, serviceTier: serviceTier ?? 'default' });
  expect((await startup(...flags)).orcaPlan?.roles[0]).toMatchObject({ automationId: timerId, action: 'bind', session: { sessionId: session } });
  registerBinding(fixture.config, role, session, 'fixture Orca chat', undefined, { backend: 'orca', sessionId: session, surface: 'chat' });
  const pending = (await startup(...flags)).orcaPlan?.roles[0];
  expect(pending?.calendar).toEqual(calendar);
  host.transcripts.delete(session);
  host.briefing = [...pending!.prompt!.matchAll(/i247 (?:briefing|counterparts) [a-f0-9]{64}/g)].map(item => item[0]).join('\n');
  expect((await startup(...flags)).next).toContain('install the YAML prompt');
  Object.assign(host.readback, { prompt, precheck: { command: schedulePrecheck(loadConfig(fixture.path), 'tick', orca) } });
}

async function verifyReuseAdmission(override: string[]) {
  const admit = () => invoke(['schedule', 'admit', '--id', 'tick']);
  const history = host.runs;
  const pending = { ...completeRun('scheduled'), id: 'scheduled-precheck', status: 'pending', sessionKind: 'terminal', chatSessionId: null };
  host.runs = [pending, { ...pending, id: 'earlier-stop', status: 'skipped_precheck' }, ...history];
  await admit();
  host.runs = [{ ...completeRun('scheduled'), chatSessionId: 'peer-chat' }, ...history.slice(1)];
  expect((await startup('--ade', 'orca', ...override)).next).toContain('Reconcile the existing run and reuse chat');
  host.runs.unshift(pending);
  await expect(admit()).rejects.toThrow('Reconcile the existing run and reuse chat');
  host.runs = [{ ...completeRun('scheduled'), automationId: 'foreign-timer' }];
  await expect(admit()).rejects.toThrow('Verify the run history');
  host.runs = history;
}

async function verifyPortableAdmission(override: string[], serviceTier: string | undefined) {
  await verifyReuseAdmission(override);
  chatProfile({ model: profile.model, effort: profile.effort, serviceTier: serviceTier === 'priority' ? 'default' : 'priority' });
  expect((await startup('--ade', 'orca', ...override)).next).toContain(`Disable automation ${timerId}`);
  await expect(invoke(['schedule', 'admit', '--id', 'tick'])).rejects.toThrow('chat or role profile changed');
  chatProfile({ model: profile.model, effort: profile.effort, serviceTier: serviceTier ?? 'default' });
  const config = loadConfig(fixture.path);
  host.beforeTimerRead = () => setOwnerStop(config, 'owner-stop:target', 'fixture STOP during timer readback');
  await expect(invoke(['schedule', 'admit', '--id', 'tick'])).rejects.toThrow('skipped by STOP');
  host.beforeTimerRead = undefined;
  resumeOwnerStop(config, 'owner-resume:target', 'fixture OWNER resume');
  await verifyChatChangeRefusal(config, 'requires the verified schedule owner');
  host.readback.precheck = { command: 'changed outside i247' };
  await expect(invoke(['schedule', 'apply', '--id', 'tick', '--role', role, '--session', session, ...override])).rejects.toThrow('readback is incomplete');
  await expect(invoke(['schedule', 'admit', '--id', 'tick'])).rejects.toThrow('desired inputs changed');
  expect((await startup('--ade', 'orca', ...override)).next).toContain(`Disable verified automation ${timerId}`);
  setOwnerStop(loadConfig(fixture.path), 'owner-stop:target', 'fixture owner STOP');
  await expect(invoke(['schedule', 'admit', '--id', 'tick'])).rejects.toThrow('skipped by current configuration or STOP');
  expect(await startup('--ade', 'orca', ...override)).toMatchObject({ step: 'owner-resume' });
}

it('tracks the root portable timer and the existing sensor schedules', () => {
  const root = loadConfig('i247.yaml');
  expect(root.scheduling?.schedules).toMatchObject({
    'crd-tick': { backend: 'ade', owner: 'coordinator', enabled: true, audience: ['coordinator'],
      timing: { kind: 'interval', intervalSeconds: 300 }, contents: { kind: 'prompt', prompt: asymmetric.stringContaining('Check i247 board') } },
    'crd-feed': { backend: 'i247' }, 'sup-feed': { backend: 'i247' },
  });
});

it.each(['ade', 'orca'] as const)('reuses the exact T3 continuation and keeps a background receipt for %s', async backend => {
  configure(backend);
  caller('t3');
  const threadId = 'target-thread';
  registerBinding(fixture.config, role, threadId, 'fixture T3 receipt');
  const options = [{ id: 'reasoningEffort', value: profile.effort }, { id: 'serviceTier', value: 'priority' }];
  const timer = { id: 'actual-t3-timer', title: 'i247:target:tick', prompt, enabled: true, projectId: 't3-project', threadId,
    threadMode: 'continue' as const, schedule: { type: 'interval' as const, everyMs: 300_000 },
    nextRunAt: backend === 'orca' ? null : new Date(Date.now() + 300_000).toISOString() };
  let liveOptions: unknown = options;
  vi.mocked(observeT3ScheduleDestination).mockImplementation(async () => ({ environmentId: 'local-t3', home: '/fixture', timeZone: 'UTC',
    kind: 't3-schedules', tasks: [timer], thread: { ...projectedThread(threadId), projectId: timer.projectId,
      modelSelection: { instanceId: 'codex', model: profile.model, options: liveOptions }, runtimeMode: 'auto', interactionMode: 'default' } }));
  const override = backend === 'orca' ? ['--override-config-ade'] : [];
  const planned = await startup('--ade', 't3', ...override);
  expect(planned.next).toContain('schedule apply');
  if (override.length) expect(planned.next).toContain('--override-config-ade');
  expect(await invoke(['schedule', 'apply', '--id', 'tick', '--role', role, '--session', threadId, ...override], 'text'))
    .toContain('reused');
  expect(writeT3Schedule).not.toHaveBeenCalled();
  caller();
  const result = JSON.parse(await invoke(['schedule', 'status'])) as ReturnType<typeof scheduleStatus>;
  expect(result.schedules.find(row => row.id === 'tick')).toMatchObject({ effectiveBackend: 't3', status: backend === 'orca' ? 'unknown' : 'active',
    observations: [{ schedulerId: timer.id, nextRunAt: timer.nextRunAt }] });
  expect((await startup('--ade', 't3', ...override)).next).not.toContain('schedule apply');
  liveOptions = undefined;
  expect((await startup('--ade', 't3', ...override)).next).toContain('T3 profile could not be verified');
  if (backend !== 'ade') return;
  const config = loadConfig(fixture.path);
  config.t3 = { environmentId: 'another-t3' };
  writeFileSync(fixture.path, stringify(config));
  expect(await invoke(['diagnostics', '--id', 'tick'], 'text')).toContain('expected another-t3');
});

it('reports an interrupted installation before planning a portable Orca schedule', async () => {
  caller('orca');
  configure('ade');
  const directory = coreStore(fixture.config).directory;
  rmSync(join(directory, 'state.json'));
  writeFileSync(join(directory, 'retained.tmp'), 'interrupted');
  const result = await startup();
  expect(result).toMatchObject({ step: 'state', state: { paths: [
    { status: 'not found' }, { status: 'not found' }, { status: 'not found' },
    { path: join(directory, 'retained.tmp'), status: 'found' },
  ] } });
  expect(await invoke(['diagnostics'])).toContain('Interrupted atomic write candidate');
  expect(result.orcaPlan).toBeUndefined();
});

it('refuses to record a reused calendar timer when STOP arrives during Orca readback', async () => {
  const timing = { kind: 'cron', expression: '0 9 * * 1-5', timezone: 'Etc/UTC' };
  const { flags, calendar } = await prepareOrcaTimer('ade', undefined, timing);
  await prepareOrcaReceipt(flags, undefined, calendar);
  Object.assign(host.readback, { enabled: true, nextRunAt: Date.parse('2026-12-23T09:00:00Z') });
  const before = structuredClone(host.readback);
  host.beforeTimerRead = () => setOwnerStop(fixture.config, 'owner-stop:target', 'controlled STOP during Orca reuse readback');
  await expectOrcaApplyRefusal(before, 'STOP before recording');
});

async function expectOrcaApplyRefusal(before: typeof host.readback, reason: string) {
  await expect(invoke(['schedule', 'apply', '--id', 'tick', '--role', role, '--session', session])).rejects.toThrow(reason);
  expect(coreStore(fixture.config).read()!.schedules).toBeUndefined();
  expect(host.readback).toEqual(before);
  expect(probe).not.toHaveBeenCalledWith(orca, asymmetric.arrayContaining(['automations', 'edit', timerId]), expect.anything(), expect.anything());
}
