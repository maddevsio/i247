import { projectedThread, reply } from '../fixtures/runtime/t3-transport.js';
import { expect, vi } from 'vitest';
import { writeFileSync } from 'node:fs';
import { stringify } from 'yaml';
import { loadConfig } from '../../src/config/file.js';
import { coreStore } from '../../src/config/state/core-store.js';
import { registerBinding } from '../../src/config/state/bindings.js';
import type { OrcaStartupReport } from '../../src/onboarding/startup-orca.js';
import { withStartupFixture } from '../fixtures/onboarding/startup.js';
import { automationId, firing, instruction, interval, orcaTest, profile, receipts, session, workspace, workspaceEffort, workspaceFlags, workspaceModel } from '../fixtures/onboarding/startup-orca.js';

orcaTest('recovers a periodic workspace timer through readback, binding, briefing and natural tick evidence', async ({ host, save, expectNext, inspect, render, bind, installation }) => {
  const settings = { mode: 'periodic', workspaceId: workspace, interval, timezone: 'UTC', instruction };
  save(settings);
  host.help = undefined;
  await expectNext('Continue in Orca Workspace Automations');
  host.help = '--disabled --workspace-mode --surface --reuse-session';
  await expectNext('Continue in Orca Workspace Automations');
  host.help = `${workspaceFlags}
--model <model>   Bot targets only
--effort <effort>   Bot targets only`;
  const next = (await inspect()).overall;
  expect(next).toMatch(/^Continue in Orca Workspace Automations[\s\S]*apply and verify these settings yourself.*ask the operator for that exact action and wait\./);
  expect(next).toContain('first verified run creates its own chat');
  expect(next).not.toMatch(/automations create|Run now/);
  expect(await render('text')).toContain(next);
  host.inventory = [{ id: automationId, name: `i247:${installation}:dispatcher`, workspaceId: workspace }];
  Object.assign(host.timer, { surface: null });
  const blocked = await inspect();
  expect(blocked).toMatchObject({ automationId, action: 'reconcile', binding: false });
  expect(blocked.overall).toContain('automationId=actual-timer');
  expect(blocked.overall).toContain('surface=chat and reuseSession=true');
  expect(blocked.overall).toContain(JSON.stringify(profile));
  expect(blocked.overall).not.toContain('Run now');
  Object.assign(host.timer, { surface: 'chat' });
  await expectNext('observedProfile');
  save({ ...settings, automationId, observedProfile: profile });
  await expectNext('install the discovery prompt');
  host.timer.prompt = `Report your actual live Orca chat session ID and workspace/worktree ${workspace} for dispatcher in installation ${installation}. Wait for verified binding before taking role actions.`;
  await expectNext('Run now once');
  const terminal = { ...firing('old-terminal', 'manual', ''), sessionKind: 'terminal', status: 'dispatch_failed', chatSessionId: null };
  host.runs = [terminal, { ...terminal, id: 'prior-completed-terminal', status: 'completed' }];
  await expectNext('Run now once on disabled automation actual-timer');
  expect(await inspect()).toMatchObject({ automationId, prompt: host.timer.prompt, binding: false });
  host.runs.unshift({ ...terminal, id: 'in-flight', status: 'running' });
  await expectNext('Inspect the existing run and chat');
  host.runs = [terminal];
  save({ ...settings, automationId, observedProfile: profile, sessionId: session });
  await expectNext('Inspect the existing run and chat');
  host.runs = [];
  await expectNext('reconcile its recorded chat');
  save({ ...settings, automationId, observedProfile: profile });
  host.runs = [firing('discovery', 'manual', 'identified'), terminal];
  await expectNext('state bind');
  bind();
  const first = await inspect();
  expect(first).toMatchObject({ binding: true, briefing: false, counterparts: false });
  expect(first.prompt).toContain(String.raw`tools'\'' bin/i247'`);
  expect(first.prompt).toContain("--role 'dispatcher' --section startup");
  expect(first.prompt).toContain("Standalone startup needs no GitHub issue.");
});

orcaTest('distinguishes working prompt delivery from terminal, validation and manual runs', async ({ host, save, expectNext, inspect, render, bind, installation }) => {
  const settings = { mode: 'periodic', workspaceId: workspace, interval, timezone: 'UTC', instruction };
  save({ ...settings, automationId, observedProfile: profile });
  host.inventory = [{ id: automationId, name: `i247:${installation}:dispatcher`, workspaceId: workspace }];
  host.runs = [firing('discovery', 'manual', 'identified')];
  bind();
  host.reply = receipts((await inspect()).prompt!);
  const initialized = await inspect();
  expect(initialized).toMatchObject({ briefing: true, counterparts: true });
  expect(initialized.recurring).toContain(instruction);
  expect(initialized.recurring).not.toContain('--section startup');
  expect(initialized.next).toContain('Replace the saved prompt');
  expect(await render('text')).toContain('recurring prompt:');
  expect(await render('text')).toContain('automation: actual-timer');
  host.timer.prompt = initialized.recurring!;
  await expectNext('Enable the verified automation');
  host.timer.enabled = true;
  const tick = receipts(initialized.recurring!);
  host.runs = [firing('manual-2', 'manual', tick), firing('manual-1', 'manual', tick)];
  await expectNext('including a natural run');
  host.runs.unshift({ ...firing('natural-discovery', 'scheduled', 'validation-only prompt'), outputSnapshot: null });
  expect((await inspect()).runs).toHaveLength(2);
  host.runs.unshift(firing('natural', 'scheduled', tick));
  expect((await inspect()).next).toBeUndefined();
  expect(await inspect()).toMatchObject({ runs: [
    { id: 'natural', origin: 'scheduled', sessionId: session, turn: 'completed' },
    { id: 'manual-2' }, { id: 'manual-1' },
  ] });
  host.runs.unshift(firing('replacement', 'scheduled', tick, 'different-chat'));
  save({ ...settings, automationId, observedProfile: profile, sessionId: session });
  await expectNext('actual chat for dispatcher has changed');
});

orcaTest('reuses an observed ordinary chat and detects another installation or profile', async ({ fixture, host, save, expectNext, inspect, bind }) => {
  const settings = { mode: 'chat', workspaceId: workspace };
  save(settings, '30658670-75eb-47a7-8fd1-36d9d9916999');
  await expect(inspect()).rejects.toThrow('another installation');
  save(settings);
  await expectNext('native Chat');
  host.help = '--surface';
  await expectNext('agent launch --environment local --json --surface chat');
  save({ ...settings, sessionId: session, observedProfile: { ...profile, model: 'other' } });
  await expectNext('Read back the exact configured profile');
  save({ ...settings, sessionId: session, observedProfile: profile });
  bind();
  const first = await inspect();
  host.unreadable = 'agent read';
  expect((await inspect()).briefing).toBe(false);
  host.unreadable = '';
  host.reply = receipts(first.prompt!);
  expect((await inspect()).next).toBeUndefined();
  expect(await inspect()).toMatchObject({ briefing: true, runs: [] });
  delete fixture.config.profiles.worker.effort;
  writeFileSync(fixture.path, stringify(fixture.config));
  save(settings);
  await expectNext('observedProfile');
  host.chat.places[0].agent = 'different';
  save({ ...settings, sessionId: session, observedProfile: profile });
  await expectNext('exact local chat');
});

orcaTest('reconciles workspace ownership and incomplete host observations before proposing actions', async ({ host, save, expectNext, installation, bind }) => {
  const settings = { mode: 'periodic', workspaceId: workspace, interval, timezone: 'UTC', instruction, observedProfile: profile };
  save(settings);
  host.unreadable = 'automations list';
  await expectNext('inventory unavailable');
  host.unreadable = '';
  host.help = workspaceFlags + workspaceModel + workspaceEffort;
  await expectNext('automations create --environment local --json --disabled --workspace-mode existing --surface chat');
  save({ ...settings, sessionId: session });
  await expectNext('cannot be selected by Workspace Automation');
  save({ ...settings, automationId });
  await expectNext('recorded ID missing');
  const name = `i247:${installation}:dispatcher`;
  host.inventory = [{ id: automationId, name, workspaceId: workspace }, { id: 'duplicate', name, workspaceId: workspace }];
  await expectNext('duplicate owner');
  host.inventory = [{ id: automationId, name: 'older adopted timer', workspaceId: workspace }, { id: 'other', name: 'another timer', workspaceId: workspace }];
  save(settings);
  await expectNext('existing automation and run records');
  save({ ...settings, automationId });
  host.inventory = [{ id: automationId, name: 'recorded ID only' }];
  host.unreadable = 'automations show';
  await expectNext('Read back the saved automation ID');
  host.unreadable = '';
  host.timer.timezone = 'Asia/Tokyo';
  await expectNext('cadence and timezone');
  host.timer.timezone = 'UTC';
  host.runs = [{ ...firing('wrong-owner', 'manual', ''), automationId: 'other' }];
  await expectNext('run records for actual-timer');
  host.runs = [{ ...firing('terminal', 'manual', ''), sessionKind: 'terminal' }];
  await expectNext('does not confirm a completed chat');
  host.runs = [firing('discovery', 'manual', '')];
  bind('previous-chat');
  await expectNext('has changed');
});

orcaTest('resolves a counterpart only through the selected installation and preserves declared owners', async ({ fixture, host, save, expectNext, inspect, bind, file, installation }) => {
  const topology = { entrypoint: 'dispatcher', actors: { dispatcher: { placement: 'standalone' }, peer: { placement: 'standalone' } } };
  const native = { owner: 'dispatcher', audience: ['dispatcher'], timing: { kind: 'interval', interval: '5m' }, contents: { kind: 'prompt', prompt: instruction } };
  const config = { ...fixture.config, roles: { dispatcher: fixture.config.roles.dispatcher, peer: fixture.config.roles.dispatcher },
    topology, scheduling: { command: ['t3'], schedules: { bot: { ...native, backend: 'orca' }, t3: { ...native, backend: 't3', audience: ['peer'] } } } };
  writeFileSync(fixture.path, stringify(config));
  await withStartupFixture(async other => { registerBinding(other.config, 'peer', 'wrong-installation-t3', 'other installation'); });
  const settings = { workspaceId: workspace, observedProfile: profile, sessionId: session };
  save({ ...settings, mode: 'periodic', interval, timezone: 'UTC', instruction });
  await expectNext('exact bound bot chat, schedule apply');
  save({ ...settings, mode: 'chat' });
  bind();
  const pending = await inspect();
  expect(pending.briefing).toBe(false);
  expect(pending.next).toMatch(/^Send the first-turn briefing/);
  expect(pending.prompt).toContain('peer: binding pending');
  expect(pending.prompt).not.toContain('wrong-installation-t3');
  expect(pending.overall).toContain('workspace and chat or periodic intent for peer');
  host.reply = receipts(pending.prompt!);
  const waiting = await inspect();
  expect(waiting).toMatchObject({
    briefing: true, counterparts: false, next: 'Verify the missing standalone bindings for peer before counterpart readback.',
  });
  expect(waiting.prompt).toBeUndefined();
  registerBinding(fixture.config, 'peer', 'same-installation-t3', 'actual peer');
  reply.thread = () => Response.json({ projection: { thread: projectedThread('same-installation-t3') } });
  const mixed = await inspect();
  expect(mixed.prompt).toContain('peer: t3 same-installation-t3');
  expect(mixed.next).toMatch(/^Send the counterpart verification prompt/);
  expect(mixed.prompt).not.toMatch(/--section startup|i247 briefing [a-f0-9]{64}/);
  host.reply += '\n' + receipts(mixed.prompt!);
  expect(await inspect()).toMatchObject({ briefing: true, counterparts: true });
  reply.thread = () => new Response(null, { status: 404 });
  expect((await inspect()).overall).toContain('Preserve the existing T3 binding');
  registerBinding(loadConfig(fixture.path), 'peer', session, 'conflicting receipt', { kind: 'standalone', role: 'peer' },
    { backend: 'orca', surface: 'chat', sessionId: session });
  writeFileSync(file, JSON.stringify({ installation, roles: {
    dispatcher: { ...settings, mode: 'chat' }, peer: { ...settings, mode: 'chat' },
  } }));
  expect((await inspect()).overall).toContain('same session or automation');
  writeFileSync(fixture.path, stringify({ ...config, scheduling: undefined }));
  const periodic = { ...settings, mode: 'periodic', interval, timezone: 'UTC', instruction };
  host.inventory = [{ id: automationId, name: `i247:${installation}:peer`, workspaceId: workspace }];
  save(periodic);
  await expectNext('An existing ordinary chat cannot be selected');
  host.inventory = [{ id: automationId, name: 'unclaimed timer', workspaceId: workspace }];
  const selected = { ...periodic, automationId };
  writeFileSync(file, JSON.stringify({ installation, roles: { dispatcher: selected, peer: selected } }));
  expect((await inspect()).overall).toContain('same session or automation');
});

orcaTest('uses the configured model when effort is unspecified and the host supports the full command', async ({ fixture, host, save, expectNext }) => {
  delete fixture.config.profiles.worker.effort;
  writeFileSync(fixture.path, stringify(fixture.config));
  const base = { workspaceId: workspace };
  host.help = workspaceFlags + workspaceModel;
  save({ ...base, mode: 'chat' });
  await expectNext("--model' 'configured' '--prompt'");
  save({ ...base, mode: 'periodic', interval, timezone: 'UTC', instruction });
  await expectNext("'--model' 'configured' '--workspace'");
  fixture.config.profiles.worker.provider = 'claude';
  writeFileSync(fixture.path, stringify(fixture.config));
  await expectNext('native Codex chat');
});

orcaTest('refuses a malformed plan, foreign role and stale binding without suggesting a launch', async ({ fixture, file, save, expectNext, inspect, installation, bind }) => {
  writeFileSync(file, 'malformed');
  await expect(inspect()).rejects.toThrow('Cannot read Orca startup plan');
  const settings = { mode: 'chat', workspaceId: workspace, observedProfile: profile };
  writeFileSync(file, JSON.stringify({ installation, roles: { foreign: settings } }));
  await expect(inspect()).rejects.toThrow('configured standalone roles');
  save(settings);
  bind();
  coreStore(fixture.config).update((state, persist) => {
    state!.bindings.dispatcher.status = 'stale';
    persist(state!);
  });
  await expectNext('stale or conflicting');
  vi.stubEnv('I247_INVOKED_LAUNCHER', undefined);
  expect((await inspect()).overall).toContain('through the installed i247 launcher');
});

orcaTest('renders the selected topology and independent Orca actions in installed startup output', async ({ fixture, host, bind, file, installation, render }) => {
  const role = fixture.config.roles.dispatcher;
  writeFileSync(fixture.path, stringify({ ...fixture.config, startupReport: true,
    roles: { dispatcher: role, clock: role, monitor: role, specialist: role },
    topology: { entrypoint: 'clock', actors: { clock: { placement: 'standalone' }, dispatcher: { placement: 'standalone' },
      monitor: { placement: 'standalone' }, specialist: { placement: 'delegate', parent: 'monitor' } } },
  }));
  bind();
  const clock = { mode: 'periodic', workspaceId: 'clock-worktree', interval, timezone: 'UTC', instruction };
  writeFileSync(file, JSON.stringify({ installation, roles: {
    clock, dispatcher: { mode: 'chat', workspaceId: workspace, observedProfile: profile },
    monitor: { mode: 'chat', workspaceId: 'monitor-worktree' },
  } }));
  host.inventory = [{ id: automationId, name: `i247:${installation}:clock`, workspaceId: clock.workspaceId }];
  Object.assign(host.timer, { workspaceId: clock.workspaceId, surface: null });
  const unplanned = await render('text', false);
  expect(unplanned).toContain('Operator choice required');
  expect(unplanned).toContain('Reconcile the recorded orca session verified-chat');
  const result = JSON.parse(await render('json')) as { next: string; orcaPlan: OrcaStartupReport };
  expect(result.next).toMatch(/^Continue in Orca Workspace Automations/);
  expect(result.orcaPlan).toMatchObject({
    entrypoint: 'clock',
    roles: [
      { role: 'clock', action: 'reconcile', automationId, binding: false },
      { role: 'dispatcher', action: 'reuse', session: { sessionId: session }, binding: true },
      { role: 'monitor', action: 'launch', binding: false },
    ],
    delegates: [{ role: 'specialist', parent: 'monitor', profile }],
  });
  expect(result.orcaPlan.roles[1].prompt).toContain("--session 'verified-chat' --check-startup");
  expect(result.orcaPlan.roles[1].prompt).toContain('clock: binding pending');
  expect(await render('text')).toMatch(/entrypoint: clock.*monitor: standalone orca; action: launch.*specialist: delegate under monitor.*periodic role template:/s);
});

orcaTest('restricts startup to reconciliation when an explicit automation ID disagrees with readback', async ({ host, save, inspect, render }) => {
  save({ mode: 'periodic', workspaceId: workspace, interval, timezone: 'UTC', instruction, automationId });
  host.inventory = [{ id: automationId, name: 'recorded timer', workspaceId: workspace }];
  Object.assign(host.timer, { enabled: true, surface: null });
  const mismatch = [
    { id: 'other-timer' }, { workspaceMode: 'new-per-run' }, { workspaceId: 'other-worktree' }, { agentId: 'claude' },
  ];
  const prohibited = /disabl|continue in orca workspace automations|reconfigure|open in|reuse session|run now|discovery prompt/i;
  for (const observed of mismatch) {
    const original = { ...host.timer };
    Object.assign(host.timer, observed);
    const report = await inspect();
    expect(report.overall).toMatch(/^Reconcile the saved automation target.*Expected .*Observed /);
    expect(report.overall).toContain(JSON.stringify(Object.values(observed)[0]));
    expect(report.prompt).toBeUndefined();
    expect(await render('text')).not.toMatch(prohibited);
    Object.assign(host.timer, original);
  }
});

orcaTest('requires profile confirmation on the exact saved automation before Run now', async ({ host, save, inspect, installation }) => {
  const plan = { mode: 'periodic', workspaceId: workspace, interval, timezone: 'UTC', instruction, observedProfile: profile };
  host.inventory = [{ id: automationId, name: `i247:${installation}:dispatcher`, workspaceId: workspace }];
  save({ ...plan, automationId });
  host.timer.prompt = (await inspect()).prompt!;
  for (const confirmation of [{}, { automationId: 'superseded-timer' }]) {
    save({ ...plan, ...confirmation });
    const report = await inspect();
    expect(report.next).toMatch(/record automationId and observedProfile together|after reconciling identity/);
    expect(report.overall).not.toMatch(/Run now|install the discovery prompt/i);
  }
  save({ ...plan, automationId });
  expect((await inspect()).overall).toContain('Run now once on disabled automation actual-timer');
});
