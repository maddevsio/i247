import '../../fixtures/onboarding/startup-mocks.js';
import { expect, it, vi } from 'vitest';
import { inspectOrcaStartup } from '../../../src/ade/orca/startup-observation.js';
import { observeOrcaChatProfile, orcaChatProfile } from '../../../src/ade/orca/chat-profile.js';
import { chatProfile, fixture, host, orca, session, workspace } from '../../fixtures/onboarding/startup-native.js';

it('reads the exact workspace profile from the configured Orca SQLite store', () => {
  chatProfile({ model: 'actual', effort: 'low', serviceTier: 'priority' });
  expect(orcaChatProfile(session, workspace)).toEqual({ provider: 'codex', model: 'actual', effort: 'low', options: { serviceTier: 'priority' } });
  expect(orcaChatProfile(session, 'foreign-workspace')).toBeUndefined();
  expect(orcaChatProfile('unreadable-session', workspace)).toBeUndefined();
  vi.stubEnv('ORCA_USER_DATA_PATH', undefined);
  vi.stubEnv('ORCA_DEV_USER_DATA_PATH', fixture.root);
  chatProfile({ model: 'actual' });
  expect(orcaChatProfile(session, workspace)).toEqual({ provider: 'codex', model: 'actual' });
});

it.each(['darwin', 'linux', undefined] as const)('leaves the role profile unknown with no local %s database', platform => {
  vi.stubEnv('ORCA_USER_DATA_PATH', undefined);
  vi.stubEnv('ORCA_DEV_USER_DATA_PATH', undefined);
  vi.stubEnv('XDG_CONFIG_HOME', platform === 'linux' ? fixture.root : undefined);
  const original = process.platform;
  Object.defineProperty(process, 'platform', { value: platform ?? 'linux' });
  try { expect(orcaChatProfile(session, workspace)).toBeUndefined(); }
  finally { Object.defineProperty(process, 'platform', { value: original }); }
});


it.each([{ model: 'other' }, { model: 'configured', optionsHint: 'foreign-option' }])(
  'refuses conflicting saved settings alongside a confirmed live model (%j)', saved => {
    chatProfile(saved);
    host.liveOptions.set(session, { current: { model: 'configured', confirmed: ['model'] } });
    expect(observeOrcaChatProfile(inspectOrcaStartup(orca), session, workspace, { provider: 'codex', model: 'configured' }))
      .toMatchObject({ matches: false });
  });
