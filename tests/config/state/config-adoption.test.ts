import { expect, it, vi } from 'vitest';
import { removeCoreBeforeAdmission, stateInstallation } from '../../fixtures/configuration/state-installation.js';
import { acceptConfiguration, adoptionReport } from '../../../src/config/state/config-adoption.js';
import { registerBinding, sessionBindingKey } from '../../../src/config/state/bindings.js';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

vi.mock('node:fs', { spy: true });

it('reports missing consumer facts honestly when a core disappears at the acceptance boundary', async () => {
  const s = stateInstallation();
  expect(adoptionReport(s.config).stateStatus).toBe('missing');
  acceptConfiguration(s.config, 'cli');
  s.store.initialize();
  await removeCoreBeforeAdmission(s.store.directory);
  acceptConfiguration(s.config, 'cli');
  expect(adoptionReport(s.config)).toMatchObject({ stateStatus: 'missing', consumers: expect.arrayContaining([expect.objectContaining({ consumer: 'cli', accepted: null, status: 'unknown' })]) });
});

function sessions() {
  const s = stateInstallation(); s.store.initialize();
  s.config.topology.actors = Object.fromEntries(Object.keys(s.config.roles).map(role => [role,
    role === 'implementer' ? { placement: 'delegate', parent: 'coordinator' } : { placement: 'standalone' },
  ]));
  s.config.scheduling = { command: ['t3'], alias: 'test', threads: {}, schedules: {} };
  registerBinding(s.config, 'coordinator', 'parent', 'Observed parent');
  for (const thread of ['worker-a', 'worker-b']) registerBinding(s.config, sessionBindingKey('implementer', thread, '749'), thread, 'Observed host receipt', {
    kind: 'delegate', role: 'implementer', parentRole: 'coordinator', parentThreadId: 'parent', task: '749',
  });
  return s;
}

it('reports each affected task instance using current placement while keeping revision and profile consumption distinct', () => {
  const s = sessions();
  acceptConfiguration(s.config, 'cli'); acceptConfiguration(s.config, 'schedule-loop');
  const accepted = adoptionReport(s.config);
  expect(accepted.consumers.slice(0, 2).every(row => row.status === 'accepted')).toBe(true);
  expect(accepted.sessionTransitions.every(row => row.action === 'verify-profile')).toBe(true);
  expect(accepted.sessionTransitions.every(row => row.acceptedRevision === null && row.profileConsumption === 'unknown' && row.liveness === 'unknown')).toBe(true);
  s.config.topology.actors = { ...s.config.topology.actors, implementer: { placement: 'delegate', parent: 'supervisor' } };
  s.store.update((state, save) => { state!.stop = { active: true, source: 'OWNER STOP' }; state!.pending.push({ id: 'loan', source: 'Guard', obligation: 'return' }); save(state!); });
  const before = s.store.read(), report = adoptionReport(s.config);
  expect(report.consumers.slice(0, 2).every(row => row.status === 'pending')).toBe(true);
  expect(report.sessionTransitions.filter(row => row.action === 'reconcile-placement').map(row => row.threadId)).toEqual(['worker-a', 'worker-b']);
  expect(report.sessionTransitions.find(row => row.threadId === 'worker-a')).toMatchObject({ role: 'implementer',
    observedPlacement: { parentRole: 'coordinator', task: '749' }, desiredPlacement: { parent: 'supervisor' }, reason: expect.stringContaining('Parent for implementer must be supervisor') });
  expect(s.store.read()).toEqual(before);
});

it('reports removed roles and changed placement without retiring or rewriting existing bindings', () => {
  const s = sessions();
  s.config.topology.actors = { ...s.config.topology.actors, implementer: { placement: 'standalone' } };
  expect(adoptionReport(s.config).sessionTransitions.filter(row => row.role === 'implementer').every(row => row.action === 'reconcile-placement')).toBe(true);
  delete s.config.roles.implementer;
  s.config.topology.actors = Object.fromEntries(Object.entries(s.config.topology.actors!).filter(([role]) => role !== 'implementer'));
  const before = s.store.read();
  expect(adoptionReport(s.config).sessionTransitions.filter(row => row.role === 'implementer').every(row => row.reason.includes('absent from desired'))).toBe(true);
  expect(s.store.read()).toEqual(before);
});

it('keeps stale, unclassified and maintenance observations unknown and preserves corrupt originals', () => {
  const s = sessions();
  registerBinding(s.config, 'role-session:unclassified:thread', 'unclassified', 'Observed session without placement');
  s.store.update((state, save) => { state!.bindings.coordinator.status = 'stale'; save(state!); });
  s.store.update((state, save) => { state!.bindings.supervisor = { threadId: 'observed-without-placement', source: 'Host observation', observedAt: new Date().toISOString(), status: 'registered' }; save(state!); });
  expect(adoptionReport(s.config).sessionTransitions.find(row => row.role === null)).toMatchObject({ action: 'observe-session', desiredPlacement: null });
  expect(adoptionReport(s.config).sessionTransitions.find(row => row.key === 'coordinator')?.action).toBe('observe-session');
  expect(adoptionReport(s.config).sessionTransitions.find(row => row.threadId === 'worker-a')).toMatchObject({ action: 'observe-session', reason: expect.stringContaining('unobserved') });
  s.store.update((state, save) => { state!.maintenance = { selection: 'bindings', snapshot: 'observed-snapshot', phase: 'snapshot', files: [] }; save(state!); });
  expect(adoptionReport(s.config)).toMatchObject({ stateStatus: 'maintenance-pending' });
  expect(adoptionReport(s.config).sessionTransitions.every(row => row.action === 'observe-session')).toBe(true);
  const path = join(s.store.directory, 'state.json'); writeFileSync(path, '{corrupt');
  expect(adoptionReport(s.config)).toMatchObject({ stateStatus: expect.stringContaining('unavailable'), sessionTransitions: [] });
  expect(readFileSync(path, 'utf8')).toBe('{corrupt');
});
