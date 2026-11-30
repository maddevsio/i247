import { readTrackedConfig } from '../../src/config/tracked-config.js';
import { expect, it } from 'vitest';
import { stateInstallation, stoppedInstallation } from '../fixtures/configuration/state-installation.js';
import { reconcileExternal, resolveObligation } from '../../src/state/state-reconciliation.js';
import { requireStopped } from '../../src/config/state/state-admission.js';
import { reconcileApplication } from '../../src/config/config-application.js';

it('refuses missing state, unknown external reconciliation and outstanding actual notification receipts', () => {
  const missing = stateInstallation();
  expect(() => resolveObligation(missing.config, 'loan', 'handed-off', 'Accepted receipt')).toThrow('State missing');
  expect(() => reconcileExternal(missing.config, 'external-obligations-reconciled', 'Observed external state')).toThrow('State missing');
  const s = stoppedInstallation();
  expect(() => reconcileExternal(s.config, 'yes', 'evidence')).toThrow('acknowledgement');
  expect(() => reconcileExternal(s.config, 'external-obligations-reconciled', '')).toThrow('source evidence');
  s.store.update((state, save) => { state!.recovery.status = 'unknown'; save(state!); });
  expect(() => requireStopped(s.store.read()!)).toThrow('External obligations unknown');
  s.store.update((state, save) => {
    state!.application = reconcileApplication({ ...s.config, workflow: readTrackedConfig('tests/fixtures/configuration/legacy-bootstrap.yaml').workflow });
    state!.application.pending = [{ role: 'coordinator', threadId: 'actual-audience' }]; save(state!);
  });
  expect(() => requireStopped(s.store.read()!)).toThrow('External obligations pending');
  expect(() => reconcileExternal(s.config, 'external-obligations-reconciled', 'Observed external state')).toThrow('Known obligations');
});

it.each(['new-obligation', 'completed-0'])('bounds completed receipts while retaining unresolved external work (%s)', id => {
  const s = stoppedInstallation();
  s.store.update((state, save) => {
    state!.resolutions = Object.fromEntries(Array.from({ length: 128 }, (_, index) => {
      const id = `completed-${index}`;
      return [JSON.stringify(id), { id, source: 'Observed external action', obligation: 'Return old loan', disposition: 'observed-resolved' as const, evidence: 'Verified fulfilled receipt', at: '2026-11-16T09:00:00Z' }];
    }));
    state!.pending = [{ id, source: 'Current external source', obligation: 'Accepted new handoff required' }, { id: 'unresolved', source: 'Guard', obligation: 'Still outstanding' }];
    save(state!);
  });
  resolveObligation(s.config, id, 'handed-off', 'Accepted current owner receipt');
  const state = s.store.read()!;
  expect(Object.keys(state.resolutions!)).toHaveLength(128);
  expect(state.resolutions![JSON.stringify(id)]).toMatchObject({ disposition: 'handed-off', obligation: 'Accepted new handoff required' });
  expect(state.pending).toEqual([{ id: 'unresolved', source: 'Guard', obligation: 'Still outstanding' }]);
  expect(state.recovery.status).toBe('unknown');
});
