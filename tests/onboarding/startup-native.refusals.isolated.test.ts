import { caller, chatProfile, completeRun, configure, discoveryPrompt, invoke, fixture, host, profile, recordDiscovery, role, session, startup, timerId, updateStartupConfig, workspace } from '../fixtures/onboarding/startup-native.js';
import { expect, it } from 'vitest';
import type { FactoryConfig } from '../../src/config/config.js';
import { loadConfig } from '../../src/config/file.js';
import { saveObservation } from '../../src/schedules/schedule-observations.js';
import { coreStore } from '../../src/config/state/core-store.js';
import { registerBinding } from '../../src/config/state/bindings.js';
import { asymmetric } from '../fixtures/assertions/asymmetric.js';

it('holds a portable timer on missing or contradictory host readback', async () => {
  configure('ade');
  caller('orca');
  host.worktrees = { truncated: true, worktrees: [] };
  expect((await startup()).next).toContain('complete local Orca worktree readback');
  host.worktrees = { truncated: false, worktrees: [] };
  expect((await startup()).next).toContain('exact project root');
  host.worktrees = { truncated: false, worktrees: [{ id: workspace, path: fixture.root, hostId: 'local', isArchived: false, isBare: false }] };
  host.automationIndexAvailable = false;
  expect((await startup()).next).toContain('complete Orca automation inventory');
  host.automationIndexAvailable = true;
  recordDiscovery(discoveryPrompt((await startup()).next));
  const name = `i247:${coreStore(fixture.config).read()!.installation.id}:${role}`;
  host.timers = [{ id: timerId, name }, { id: 'duplicate', name }];
  expect((await startup()).next).toContain('reconcile the existing workspace automation identity');
  host.timers.pop();
  host.readback.workspaceId = 'another-workspace';
  expect((await startup()).next).toContain('did not confirm the configured local workspace');
  Object.assign(host.readback, { workspaceId: workspace, surface: 'terminal', enabled: true });
  expect((await startup()).next).toContain('before correcting Chat and Reuse session');
  host.readback.enabled = false;
  expect((await startup()).next).toContain('Rerun');
  Object.assign(host.readback, { surface: 'chat', rrule: '*/10 * * * *' });
  expect((await startup()).next).toContain('reconcile the YAML cadence');
  host.readback.rrule = '*/5 * * * *';
  host.runs = [{ ...completeRun('manual'), automationId: 'foreign-timer' }];
  expect((await startup()).next).toContain('Verify the run history');
  host.runs = [{ ...completeRun('manual'), status: 'failed' }];
  expect((await startup()).next).toContain('Reconcile the existing run and reuse chat');
  host.runs = [completeRun('manual')];
  host.chatRead = undefined;
  expect((await startup()).next).toContain('Verify the native role chat');
});

it('finds a regular role chat by its exact discovery prompt without provisioning a disabled timer', async () => {
  configure('ade', false);
  host.launchHelp = '--surface --model --effort';
  host.models = { agent: profile.provider, models: [{ id: profile.model, efforts: [{ value: profile.effort }] }] };
  caller('orca');
  host.orcaAgents = { truncated: true, agents: [] };
  expect((await startup()).next).toContain('complete Orca chat inventory');
  host.orcaAgents = { truncated: false, agents: [] };
  const launched = (await startup()).orcaPlan?.roles[0];
  expect(launched).toMatchObject({ action: 'launch', next: asymmetric.stringContaining('same discovery prompt') });
  expect(launched?.next).not.toContain('automations create');
  host.orcaAgents = { truncated: false, agents: [{ kind: 'chat', agent: 'codex', orcaSessionId: session, worktreeId: workspace }] };
  host.chatReply = { kind: 'other' };
  expect((await startup()).next).toContain('Read the existing Orca chats');
  host.chatReply = { kind: 'chat', orcaSessionId: session, entries: [{ role: 'user', text: launched?.prompt }] };
  expect((await startup()).next).toContain('Persist the configured profile in the exact Orca chat');
  host.orcaAgents = { truncated: false, agents: [session, 'different-chat'].map(orcaSessionId =>
    ({ kind: 'chat', agent: 'codex', orcaSessionId, worktreeId: workspace })) };
  host.transcripts.set('different-chat', { ...host.chatReply, orcaSessionId: 'different-chat' });
  expect((await startup()).next).toContain('Multiple chats');
  host.orcaAgents = { truncated: false, agents: [{ kind: 'chat', agent: 'codex', orcaSessionId: session, worktreeId: workspace }] };
  host.otherChats.set(session, { ...host.chatRead, orcaSessionId: 'wrong-chat' });
  expect((await startup()).next).toContain('The exact local chat, workspace and provider must match');
  host.otherChats.delete(session);
  chatProfile({ model: profile.model, effort: profile.effort, serviceTier: profile.options.serviceTier });
  expect((await startup()).orcaPlan?.roles[0]).toMatchObject({ action: 'bind' });
  registerBinding(fixture.config, role, session, 'verified fixture', undefined, { backend: 'orca', sessionId: session, surface: 'chat' });
  expect((await startup()).orcaPlan?.roles[0]).toMatchObject({ action: 'reuse' });
});

it('keeps a different backend receipt visible and refuses overriding a role onto it', async () => {
  configure('ade');
  const config = loadConfig(fixture.path);
  const state = coreStore(config).read()!;
  saveObservation(config, { installationId: state.installation.id, scheduleId: 'tick', backend: 'orca',
    schedulerId: 'old-orca-timer', observedAt: new Date().toISOString(), source: 'fixture Orca timer',
    availability: 'observed', enabled: true, nextRunAt: null, ownerSession: session,
    recipients: { [role]: session }, acceptedRevision: null, timing: null, contents: null });
  expect(await startup('--ade', 't3')).toMatchObject({ step: 'ade-schedule-conflict' });
  await expect(invoke(['schedule', 'apply', '--id', 'tick', '--role', role, '--session', 'actual-t3-thread',
    '--override-config-ade'])).rejects.toThrow('Verify the actual owner ADE binding');
  await expect(invoke(['schedule', 'apply', '--id', 'tick', '--role', role, '--session', 'actual-t3-thread']))
    .rejects.toThrow('Verify the schedule owner and recipient bindings');
  registerBinding(config, role, 'actual-t3-thread', 'fixture T3 receipt');
  await expect(invoke(['schedule', 'apply', '--id', 'tick', '--role', role, '--session', 'actual-t3-thread']))
    .rejects.toThrow('foreign backend receipt');
  configure('ade', false);
  await expect(invoke(['schedule', 'apply', '--id', 'tick', '--role', role, '--session', 'actual-t3-thread']))
    .rejects.toThrow('requires enabled intent');
});

it('refuses an Orca apply without exact chat readback and rejects admission without a retained receipt', async () => {
  configure('ade');
  const config = loadConfig(fixture.path);
  registerBinding(config, role, session, 'fixture chat', undefined, { backend: 'orca', sessionId: session, surface: 'chat' });
  await expect(invoke(['schedule', 'admit', '--id', 'tick'])).rejects.toThrow('requires a verified workspace timer receipt');
  host.worktrees = { truncated: true, worktrees: [] };
  await expect(invoke(['schedule', 'apply', '--id', 'tick', '--role', role, '--session', session]))
    .rejects.toThrow('readback is incomplete');
});

it('passes an arbitrary provider ID as a separate timer creation argument', async () => {
  configure('ade');
  updateStartupConfig(config => { config.profiles.worker.provider = 'opencode'; });
  caller('orca');
  expect((await startup()).next).toContain("'--provider' 'opencode'");
});

it('preserves a configured absence of schedules when the global override is explicit', async () => {
  const result = await startup('--ade', 't3', '--override-config-ade');
  expect(result).toMatchObject({ step: 'standalone-launch', forcedADE: 't3', nativeSchedules: [] });
  expect(await invoke(['startup', '--ade', 't3', '--override-config-ade'], 'text')).toContain('recheck: i247 startup');
});

it('discloses a disabled foreign declaration while completing T3 startup for the remaining config', async () => {
  configure('orca', false);
  caller('t3');
  const config = loadConfig(fixture.path);
  registerBinding(config, role, 'actual-t3-thread', 'fixture T3 receipt');
  expect(await startup()).toMatchObject({ step: 'schedules', disabledSchedules: [{ id: 'tick', backend: 'orca' }] });
  updateStartupConfig(current => { current.scheduling!.schedules.digest.enabled = false; });
  expect(await startup()).toMatchObject({ step: 'done', disabledSchedules: [{ id: 'tick', backend: 'orca' }] });
  configure('ade', false);
  expect(await invoke(['schedule', 'status'], 'text')).toContain('Intentionally disabled');
  await expect(invoke(['schedule', 'status', '--override-config-ade'])).rejects.toThrow('only with schedule apply');
});

it('does not infer the backend of a disabled portable schedule before a role is bound', async () => {
  configure('ade', false);
  expect(JSON.parse(await invoke(['schedule', 'status']))).toMatchObject({
    schedules: [ { id: 'tick', effectiveBackend: null, status: 'disabled' }, { id: 'digest' } ],
  });
});

const invalidConfigurations = [
  {
    backend: 'orca', step: 'ade-binding-conflict', message: 'tick: worker is bound to t3',
    update(config: FactoryConfig) {
      config.roles.worker = { ...config.roles.dispatcher };
      config.scheduling!.schedules.tick.owner = 'worker';
      config.scheduling!.threads.worker = 'pinned-t3-owner';
      return { ...config, topology: { ...config.topology, actors: { ...config.topology.actors, worker: { placement: 'delegate', parent: role } } } };
    },
  },
  {
    backend: 't3', step: 'config-check', message: 'one recurring prompt per standalone audience role',
    update(config: FactoryConfig) {
      config.scheduling!.schedules.second = { ...config.scheduling!.schedules.tick };
    },
  },
];

it.each(invalidConfigurations)('reports $step for unsupported native configuration in $backend', async test => {
  configure('ade');
  updateStartupConfig(test.update);
  expect(await startup('--ade', test.backend)).toMatchObject({ step: test.step, checked: asymmetric.stringContaining(test.message) });
});

it('routes a changed calendar rule to native edit on the same Orca timer', async () => {
  configure('ade', true, { timing: { kind: 'cron', expression: '0 9 * * 1-5', timezone: 'Etc/UTC' } });
  caller('orca');
  host.worktrees = { truncated: false, worktrees: [{ id: workspace, path: fixture.root, hostId: 'local', isArchived: false, isBare: false }] };
  const create = (await startup()).next;
  expect(create).toContain("automations create");
  expect(create).toContain("'--trigger' '0 9 * * 1-5' '--timezone' 'Etc/UTC'");
  host.timers = [{ id: timerId, name: `i247:${coreStore(fixture.config).read()!.installation.id}:${role}` }];
  host.readback.enabled = true;
  const replacement = (await startup()).next;
  expect(replacement).toContain(`automations edit '${timerId}'`);
  expect(replacement).toContain("'--trigger' '0 9 * * 1-5' '--timezone' 'Etc/UTC'");
  expect(replacement).not.toContain('--disabled');
});

it.each([
  ['rrule', 'FREQ=DAILY;INTERVAL=3;BYHOUR=9;BYMINUTE=0', 'INTERVAL=3'],
  ['cron', '*/90 * * * *', '*/90'],
  ['cron', '0x10 9 * * *', '0x10'],
  ['rrule', 'FREQ=DAILY;COUNT=5;BYHOUR=9;BYMINUTE=0', 'COUNT=5'],
  ['rrule', 'FREQ=DAILY;BYHOUR=9;BYMINUTE=0;BYHOUR=10', 'BYHOUR=10'],
  ['rrule', 'FREQ=MONTHLY;BYHOUR=9;BYMINUTE=0', 'FREQ'],
  ['rrule', 'FREQ=WEEKLY;BYHOUR=9;BYMINUTE=0', 'BYDAY'],
])('keeps the timer and receipt untouched for an unverifiable legacy %s', async (kind, expression, refused) => {
  const timing = { kind, expression, timezone: 'Etc/UTC' };
  configure('ade', true, { timing });
  caller('orca');
  const store = coreStore(fixture.config);
  host.worktrees = { truncated: false, worktrees: [{ id: workspace, path: fixture.root, hostId: 'local', isArchived: false, isBare: false }] };
  host.timers = [{ id: timerId, name: `i247:${store.read()!.installation.id}:${role}` }];
  Object.assign(host.readback, { enabled: true, rrule: timing.expression, timezone: timing.timezone,
    nextRunAt: Date.parse('2026-12-22T09:00:00Z') });
  registerBinding(fixture.config, role, session, 'verified fixture', undefined, { backend: 'orca', sessionId: session, surface: 'chat' });
  const before = structuredClone(host.readback);
  expect((await startup()).next).toContain(`cannot verify the requested recurrence part "${refused}"`);
  await expect(invoke(['schedule', 'apply', '--id', 'tick', '--role', role, '--session', session])).rejects.toThrow('readback is incomplete');
  expect(store.read()!.schedules).toBeUndefined();
  expect(host.readback).toEqual(before);
});
