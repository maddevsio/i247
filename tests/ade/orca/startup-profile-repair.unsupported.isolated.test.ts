import { expect, it } from 'vitest';
import { registerBinding } from '../../../src/config/state/bindings.js';
import { configure, fixture, role, session, startup } from '../../fixtures/onboarding/startup-native.js';

it('guides manual profile confirmation when the fenced Linux repair is unavailable', async () => {
  configure('ade', false);
  registerBinding(fixture.config, role, session, 'Controlled native chat', undefined,
    { backend: 'orca', sessionId: session, surface: 'chat' });
  const platform = process.platform;
  Object.defineProperty(process, 'platform', { value: 'darwin' });
  try {
    const result = await startup('--ade', 'orca');
    expect(result.next).toContain('Inspect and confirm the effective settings');
    expect(result.next).not.toContain('node - ');
  } finally { Object.defineProperty(process, 'platform', { value: platform }); }
});
