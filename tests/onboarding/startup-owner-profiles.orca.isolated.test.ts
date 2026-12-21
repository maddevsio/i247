import { expect, it } from 'vitest';
import { loadConfig } from '../../src/config/file.js';
import { coreStore } from '../../src/config/state/core-store.js';
import { resolvedRoleProfiles } from '../../src/state/owner-profiles.js';
import { configure, fixture, host, invoke, startup, updateStartupConfig } from '../fixtures/onboarding/startup-native.js';

it('returns to owner approval after changing a bootstrap profile rejected by the selected Orca route', async () => {
  configure('ade', false);
  const actor = ['--role', 'dispatcher', '--session', 'test-operator'];
  coreStore(fixture.config).update((state, save) => {
    state!.ownerProfiles = { required: true };
    save(state!);
  });
  const approve = () => invoke(['state', 'approve-profiles', ...actor, '--text', 'OWNER explicitly approves the configured role profile',
    '--value', JSON.stringify(resolvedRoleProfiles(loadConfig(fixture.path)))]);
  updateStartupConfig(config => { config.profiles.worker.provider = 'claude'; });
  await approve();
  const refused = await startup('--ade', 'orca');
  expect(JSON.stringify(refused)).toContain('Orca standalone binding requires native Codex chat');
  expect(JSON.stringify(refused)).toContain('Ask the OWNER');
  expect(refused.orcaPlan?.roles[0].action).not.toBe('launch');

  updateStartupConfig(config => { config.profiles.worker = { provider: 'codex', model: 'configured', effort: 'xhigh' }; });
  const changed = await startup('--ade', 'orca');
  expect(changed.step).toBe('owner-profiles');
  expect(changed.checked).toMatch(/approved .*"provider":"claude".*current .*"effort":"xhigh"/);
  expect(changed.orcaPlan).toBeUndefined();

  host.launchHelp = '--surface --model --effort';
  host.models = { agent: 'codex', models: [{ id: 'configured', efforts: [{ value: 'xhigh' }] }] };
  await approve();
  expect((await startup('--ade', 'orca')).orcaPlan?.roles[0].action).toBe('launch');
});

it('shows observed Orca effort choices and withholds launch until the owner approves an alternative', async () => {
  configure('ade', false);
  const actor = ['--role', 'dispatcher', '--session', 'test-operator'];
  const approve = () => invoke(['state', 'approve-profiles', ...actor, '--text', 'OWNER accepts this effort',
    '--value', JSON.stringify(resolvedRoleProfiles(loadConfig(fixture.path)))]);
  host.launchHelp = '--surface --model --effort';
  host.models = { agent: 'codex', models: [
    { id: 'configured', efforts: [{ value: 'xhigh' }] }, { id: 'another-model', efforts: [] },
  ] };
  updateStartupConfig(config => { config.profiles.worker = { provider: 'codex', model: 'configured', effort: 'medium' }; });
  await approve();
  const rejected = await startup('--ade', 'orca');
  expect(rejected.next).toContain('did not confirm codex/configured/medium');
  expect(rejected.next).toContain('configured (xhigh)');
  expect(rejected.next).toContain('another-model (no explicit effort listed)');
  expect(rejected.next).toContain('Ask the OWNER');
  expect(rejected.orcaPlan?.roles[0].action).not.toBe('launch');
  updateStartupConfig(config => { config.profiles.worker.effort = 'xhigh'; });
  expect((await startup('--ade', 'orca')).step).toBe('owner-profiles');
  await approve();
  expect((await startup('--ade', 'orca')).orcaPlan?.roles[0].action).toBe('launch');
});
