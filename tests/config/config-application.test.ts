import { expect, it } from 'vitest';
import { applicationReport, applicationSnapshot, reconcileApplication, renderApplication } from '../../src/config/config-application.js';
import { applicationScenario } from '../fixtures/configuration/config-application.js';

it('keeps the observed baseline across multiple unconsumed edits, with a safe first unknown', () => {
  const s = applicationScenario();
  const a = reconcileApplication(s.config, 'example');
  expect(applicationReport('example', a).change).toMatchObject({ oldEffective: null, baselineStatus: 'unknown' });
  expect(renderApplication(applicationReport('example', a))).toContain('unknown -> "serial"');
  a.latestConsumedRevision = a.current.revision;
  s.config.projects.example.delivery.strategy = 'batch';
  const b = reconcileApplication(s.config, 'example', a);
  expect(applicationReport('example', b)).toMatchObject({ change: { oldEffective: 'serial', newDesired: 'batch', batchMax: 3 }, queueConsumption: { status: 'pending' } });
  s.config.projects.example.delivery.batch.max = 2;
  const c = reconcileApplication(s.config, 'example', b);
  expect(c.current.before).toEqual(a.current.before === null ? { revision: a.current.revision, projection: a.current.projection } : a.current.before);
  expect(reconcileApplication(s.config, 'example', c)).toEqual(c);
  c.latestConsumedRevision = c.current.revision;
  expect(applicationReport('example', c).queueConsumption.status).toBe('observed');
  expect(renderApplication(applicationReport('example', c))).toContain('"serial" -> "batch"');
});

it('uses actual head-contains-base serial semantics and detects configured route changes without a delivery history', () => {
  const s = applicationScenario();
  s.config.projects.example.delivery = { ...s.config.projects.example.delivery, strategy: 'batch', freshness: 'head-contains-base' };
  expect(applicationSnapshot(s.config, 'example').projection).toMatchObject({ mode: 'serial', batchMax: 1 });
  delete s.config.projects.example.delivery.strategy;
  const state = reconcileApplication(s.config, 'example');
  expect(state.current.projection.strategy).toBeNull();
  state.pending = [];
  expect(reconcileApplication(s.config, 'example', state).pending).toEqual([]);
  s.config.projects.example.scheduling!.threads.coordinator = 'replacement';
  expect(reconcileApplication(s.config, 'example', state).pending).toEqual([{ role: 'coordinator', threadId: 'replacement' }]);
  delete s.config.projects.example.scheduling;
  expect(reconcileApplication(s.config, 'example', state).pending[0].threadId).toBeNull();
});

it('keeps application facts when the optional delivery guidance unit is disabled', () => {
  const s = applicationScenario();
  s.config.projects.example.policies = { overrides: { 'delivery-batching': { enabled: false } } };
  const state = reconcileApplication(s.config, 'example');
  expect(applicationReport('example', state)).toMatchObject({ rule: '', change: { mode: 'serial' } });
});
