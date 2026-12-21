import { expect, it } from 'vitest';
import { loadConfig } from '../../src/config/file.js';
import { coreStore } from '../../src/config/state/core-store.js';
import { resolvedRoleProfiles } from '../../src/state/owner-profiles.js';
import { configure, fixture, host, invoke, profile, role } from '../fixtures/onboarding/startup-native.js';

it('renders the recorded owner approval through the state text command', async () => {
  configure('ade', false);
  const config = loadConfig(fixture.path);
  const assignments = resolvedRoleProfiles(config);
  const output = await invoke(['state', 'approve-profiles', '--role', role, '--session', 'fixture-operator',
    '--value', JSON.stringify(assignments), '--text', 'OWNER approves these profiles'], 'text');
  const approval = coreStore(config).read()?.ownerProfiles?.approval;
  expect(approval?.assignments).toEqual(assignments);
  expect(output).toBe(`State approve-profiles: OWNER role profile approval recorded at ${approval?.recordedAt}\n`);
});

it('renders the first-turn prompt for an ordinary Orca launch', async () => {
  configure('ade', false);
  const supported = { id: profile.model, efforts: [{ value: profile.effort }] };
  Object.assign(host, { models: { agent: profile.provider, models: [supported] }, launchHelp: '--surface --model --effort' });
  const output = await invoke(['startup', '--ade', 'orca'], 'text');
  expect(output).toContain('action: launch');
  expect(output).toContain(`prompt:\nYou are ${role} for installation `);
});
