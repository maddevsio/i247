import { beforeEach, expect, it } from 'vitest';
import { applicationReport, applicationSnapshot, reconcileApplication, renderApplication } from '../../src/config/config-application.js';
import { applicationScenario } from '../fixtures/configuration/config-application.js';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';

let s: ReturnType<typeof applicationScenario>;
beforeEach(() => {
  s = applicationScenario();
  s.config.workflow = parse(readFileSync('examples/factory.yaml', 'utf8')).workflow;
});

it('keeps the observed baseline across multiple unconsumed edits, with a safe first unknown', () => {
  const a = reconcileApplication(s.config);
  expect(applicationReport('example', a).change).toMatchObject({ oldEffective: null, baselineStatus: 'unknown' });
  expect(renderApplication(applicationReport('example', a))).toContain('unknown -> "serial"');
  a.latestConsumedRevision = a.current.revision;
  s.config.delivery.strategy = 'batch';
  const b = reconcileApplication(s.config, a);
  expect(applicationReport('example', b)).toMatchObject({ change: { oldEffective: 'serial', newDesired: 'batch', batchMax: 3 }, queueConsumption: { status: 'pending' } });
  s.config.delivery.batch.max = 2;
  const c = reconcileApplication(s.config, b);
  expect(c.current.before).toEqual(a.current.before === null ? { revision: a.current.revision, projection: a.current.projection } : a.current.before);
  expect(reconcileApplication(s.config, c)).toEqual(c);
  c.latestConsumedRevision = c.current.revision;
  expect(applicationReport('example', c).queueConsumption.status).toBe('observed');
  expect(renderApplication(applicationReport('example', c))).toContain('"serial" -> "batch"');
});

it('uses actual head-contains-base serial semantics and detects configured route changes without a delivery history', () => {
  s.config.delivery = { ...s.config.delivery, strategy: 'batch', freshness: 'head-contains-base' };
  expect(applicationSnapshot(s.config).projection).toMatchObject({ mode: 'serial', batchMax: 1 });
  delete s.config.delivery.strategy;
  const state = reconcileApplication(s.config);
  expect(state.current.projection.strategy).toBeNull();
  state.pending = [];
  expect(reconcileApplication(s.config, state).pending).toEqual([]);
  s.config.scheduling!.threads.coordinator = 'replacement';
  expect(reconcileApplication(s.config, state).pending).toEqual([{ role: 'coordinator', threadId: 'replacement' }]);
  delete s.config.scheduling;
  expect(reconcileApplication(s.config, state).pending[0].threadId).toBeNull();
});

it('keeps application facts when the optional delivery guidance unit is disabled', () => {
  s.config.policies = { overrides: { 'delivery-batching': { enabled: false } } };
  const state = reconcileApplication(s.config);
  expect(applicationReport('example', state)).toMatchObject({ rule: '', change: { mode: 'serial' } });
});

it('routes announcements to the explicit delivery actor and preserves revision and consumption on route changes', () => {
  const before = reconcileApplication(s.config);
  before.pending = []; before.latestConsumedRevision = before.current.revision;
  s.config.roles.shipper = { ...s.config.roles.coordinator, permissions: ['github.update', 'delivery.execute'] };
  s.config.workflow!.stages.delivery.owner = { roles: ['shipper'] };
  s.config.scheduling!.threads.shipper = 'delivery-session';
  const routed = reconcileApplication(s.config, before);
  expect(routed.current.recipient).toEqual({ role: 'shipper', threadId: 'delivery-session' });
  expect(routed.pending).toEqual([routed.current.recipient]);
  expect(routed.current.revision).toBe(before.current.revision);
  expect(routed.current.before).toEqual(before.current.before);
  expect(routed.latestConsumedRevision).toBe(before.latestConsumedRevision);
  delete s.config.scheduling!.threads.shipper;
  const unresolved = reconcileApplication(s.config, routed);
  expect(unresolved.pending).toEqual([{ role: 'shipper', threadId: null }]);
  expect(applicationReport('example', unresolved).announcement.next).toContain('explicit delivery recipient shipper');
});

it('refuses missing, ambiguous and unauthorized announcement routes without changing previous evidence', () => {
  const before = reconcileApplication(s.config), snapshot = structuredClone(before);
  const workflow = s.config.workflow;
  delete s.config.workflow;
  expect(() => reconcileApplication(s.config, before)).toThrow('Missing workflow delivery recipient');
  s.config.workflow = workflow;
  s.config.workflow!.stages.delivery.owner = { roles: ['coordinator', 'supervisor'] };
  expect(() => reconcileApplication(s.config, before)).toThrow('Ambiguous workflow delivery recipient: coordinator, supervisor');
  s.config.workflow!.stages.delivery.owner = { roles: ['coordinator'] };
  s.config.roles.coordinator.permissions = ['github.update'];
  expect(() => reconcileApplication(s.config, before)).toThrow('requires github.update and delivery.execute');
  expect(before).toEqual(snapshot);
});
