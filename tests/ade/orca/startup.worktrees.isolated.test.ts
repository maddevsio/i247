import { expect, it } from 'vitest';
import { join } from 'node:path';
import { coreStore } from '../../../src/config/state/core-store.js';
import { loadConfig } from '../../../src/config/file.js';
import { registerBinding } from '../../../src/config/state/bindings.js';
import { schedulePrecheck } from '../../../src/ade/orca/schedule-precheck.js';
import { asymmetric } from '../../fixtures/assertions/asymmetric.js';
import {
  caller, chatProfile, completeRun, configure, fixture, host, invoke, orca, profile, prompt,
  role, session, startup, timerId, updateStartupConfig, verifyChatChangeRefusal, workspace,
} from '../../fixtures/onboarding/startup-native.js';

it('retains two exact Orca role worktrees and the same timer when the config root has no workspace', async () => {
  configure('t3');
  caller('orca');
  const peer = 'peer';
  const peerChat = 'peer-chat';
  const peerWorkspace = 'peer-workspace';
  const project = join(fixture.root, '.git');
  const rolePath = join(fixture.root, 'role-worktree');
  const peerPath = join(fixture.root, 'peer-worktree');
  updateStartupConfig(config => {
    config.scheduling!.schedules.tick.owner = peer;
    return {
      ...config, roles: { ...config.roles, [peer]: config.roles[role] },
      topology: { ...config.topology, actors: { ...config.topology.actors, [peer]: { placement: 'standalone' } } },
    };
  });
  const config = loadConfig(fixture.path);
  host.worktrees = { truncated: false, worktrees: [
    { id: workspace, path: rolePath, hostId: 'local', isArchived: false, isBare: false },
    { id: peerWorkspace, path: peerPath, hostId: 'local', isArchived: false, isBare: false },
  ] };
  for (const path of [fixture.root, rolePath, peerPath]) host.gitProjects.set(path, project);
  const observedProfile = { model: profile.model, effort: profile.effort, serviceTier: profile.options.serviceTier };
  chatProfile(observedProfile);
  chatProfile(observedProfile, peerChat, peerWorkspace);
  host.otherChats.set(peerChat, { kind: 'chat', orcaSessionId: peerChat,
    places: [{ kind: 'chat', hostId: 'local', worktreeId: peerWorkspace, agent: 'codex' }] });
  for (const [actor, id] of [[role, session], [peer, peerChat]]) {
    registerBinding(config, actor, id, 'fixture verified chat', undefined, { backend: 'orca', sessionId: id, surface: 'chat' });
  }
  const state = coreStore(config).read()!;
  host.timers = [{ id: timerId, name: `i247:${state.installation.id}:${role}` }];
  host.runs = [completeRun('manual')];
  Object.assign(host.readback, { prompt, precheck: { command: schedulePrecheck(config, 'tick', orca) } });
  const flags = ['--ade', 'orca', '--override-config-ade'];
  const startupPlan = await startup(...flags);
  expect(startupPlan.orcaPlan?.roles).toMatchObject([
    { role, action: 'reuse', workspaceId: workspace, automationId: timerId, session: { sessionId: session } },
    { role: peer, action: 'reuse', workspaceId: peerWorkspace, session: { sessionId: peerChat } },
  ]);
  host.briefing = [...startupPlan.orcaPlan!.roles[0].prompt!.matchAll(/i247 (?:briefing|counterparts) [a-f0-9]{64}/g)]
    .map(item => item[0]).join('\n');
  expect((await startup(...flags)).orcaPlan?.roles[0].next).toContain(`--role ${peer} --session '${peerChat}'`);
  const peerObservation = host.otherChats.get(peerChat);
  host.otherChats.set(peerChat, { kind: 'chat', orcaSessionId: 'different-chat' });
  expect((await startup(...flags)).orcaPlan?.roles[0].next).toContain(`Verify the bound ${peer} session`);
  host.otherChats.set(peerChat, peerObservation);
  const apply = ['schedule', 'apply', '--id', 'tick', '--role', peer, '--session', peerChat, '--override-config-ade'];
  await invoke(apply);
  expect((await startup(...flags)).orcaPlan?.roles[0]).toMatchObject({ automationId: timerId, workspaceId: workspace });
  await verifyChatChangeRefusal(config, 'requires the verified reuse chat');
  host.otherChats.set(session, host.otherChats.get(peerChat));
  expect((await startup(...flags)).orcaPlan?.roles[0].action).toBe('reconcile');
  host.otherChats.delete(session);
  host.gitProjects.set(rolePath, '/another-project/.git');
  expect((await startup(...flags)).orcaPlan?.roles[0]).toMatchObject({ action: 'reconcile',
    next: asymmetric.stringContaining(`bound Orca chat ${session} and its Git project`) });
  await expect(invoke(apply))
    .rejects.toThrow('readback is incomplete');
});
