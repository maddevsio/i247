import { expect, it } from 'vitest';
import { stateInstallation, stoppedInstallation } from '../fixtures/configuration/state-installation.js';
import { resumeOwnerStop } from '../../src/state/state-resume.js';

it('requires an explicit source-backed OWNER instruction and preserves outstanding obligations', () => {
  const missing = stateInstallation();
  expect(() => resumeOwnerStop(missing.config, `owner-resume:${missing.config.id}`, 'OWNER instruction')).toThrow('State absent');
  const s = stoppedInstallation();
  expect(() => resumeOwnerStop(s.config, 'yes', 'OWNER instruction')).toThrow('owner-resume');
  expect(() => resumeOwnerStop(s.config, `owner-resume:${s.config.id}`, '')).toThrow('provenance');
  s.store.update((state, save) => { state!.pending.push({ id: 'loan', source: 'Guard', obligation: 'return' }); save(state!); });
  expect(resumeOwnerStop(s.config, `owner-resume:${s.config.id}`, 'Explicit OWNER instruction')).toMatchObject({ processesRestarted: false, sessionsCreated: false, obligations: [{ id: 'loan' }] });
  expect(s.store.read()).toMatchObject({ stop: { active: false }, pending: [{ id: 'loan' }], recovery: { hold: false } });
});
