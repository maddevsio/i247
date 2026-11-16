import { expect, it } from 'vitest';
import { z } from 'zod';
import type { Unit } from '../../src/config/policy-unit.js';
import { configuration } from '../fixtures/fixture.js';
import { checkConsistency, effectiveUnits, resolvePolicies } from '../../src/config/policy-resolve.js';
import { policyRegistry } from '../../src/config/policy-registry.js';
import { parseConfig } from '../../src/config/config.js';
import { startupContext } from '../../src/bootstrap/bootstrap.js';

it('renders the five migrated units from current config with deterministic goldens', () => {
  const config = configuration();
  const project = config.projects.example;
  project.delivery = { ...project.delivery, freshness: 'merge-result', batch: { max: 4 } };
  project.sensors = { 'host-load': { enabled: true, audience: [], waitingMinutes: 20, thresholds: [{ path: 'load5', above: 7 }] } };
  project.priorities = [{ name: 'incident', urgentMessages: true }];
  const coordinator = resolvePolicies(config, 'example', { role: 'coordinator', point: 'briefing' });
  expect(coordinator).toEqual(expect.arrayContaining([
    'ci-dispatch-before-wait: follow ci-status prerequisites and dispatch once if suggested before waiting for exact-SHA CI; status reads do not start CI.',
    'delivery-batching: deliver decided PRs promptly through deliver-queue, up to 4 per candidate CI (batch); do not wait for unrelated tasks.',
    'host-load-launch: read current host load before launch; load5 above 7; advisory only.',
    'steer-only-urgent: steer only for act on urgent tasks (incident); queue everything else; steer interrupts in-flight tool calls.',
  ]));
  const supervisor = resolvePolicies(config, 'example', { role: 'supervisor', point: 'briefing' });
  expect(supervisor[0]).toBe('bundle-small-tasks: consider 2–5 related small tasks in one task/PR; keep one commit per original and bundled-into references; close originals on delivery.');
  project.delivery.batch!.max = 1;
  project.sensors['host-load'].thresholds[0].above = 10;
  expect(resolvePolicies(config, 'example', { role: 'coordinator', point: 'turn', verb: 'board' }).join('\n')).toContain('one decided PR per candidate CI (serial)');
  expect(resolvePolicies(config, 'example', { role: 'coordinator', point: 'briefing' }).join('\n')).toContain('above 10');
});

it('disables optional briefing guidance and refuses invalid config overrides', () => {
  const config = configuration();
  const project = config.projects.example;
  project.policies = { overrides: { 'bundle-small-tasks': { enabled: false } } };
  expect(startupContext(parseConfig(config), 'supervisor', 'example')).not.toContain('bundle-small-tasks:');
  for (const [id, params] of [['missing', {}], ['bundle-small-tasks', { other: 2 }], ['bundle-small-tasks', { minBundle: '2' }],
    ['delivery-batching', { max: 2 }], ['bundle-small-tasks', { minBundle: 6 }], ['bundle-small-tasks', { minBundle: null }]] as const) {
    project.policies.overrides = { [id]: { params } };
    expect(() => parseConfig(config), id).toThrow(new RegExp(id));
  }
  project.policies.overrides = { 'bundle-small-tasks': { params: { minBundle: 3, maxBundle: 4 } } };
  expect(startupContext(parseConfig(config), 'supervisor', 'example')).toContain('3–4');
});

it('checks same-scope contradictions with ids and permits distinct scopes and disabled units', () => {
  const project = configuration().projects.example;
  const original = policyRegistry.find(unit => unit.id === 'steer-only-urgent')!;
  const conflict: Unit = { ...original, id: 'conflict', claim: { scope: {}, action: 'steer-nonurgent', effect: 'required' } };
  expect(() => checkConsistency(effectiveUnits(project, 'policies', [original, conflict]), 'policies')).toThrow('steer-only-urgent, conflict');
  checkConsistency(effectiveUnits(project, 'policies', [original, { ...original, id: 'same' }, { ...conflict, applies: { roles: ['supervisor'] } }]), 'policies');
  project.policies = { overrides: { conflict: { enabled: false } } };
  checkConsistency(effectiveUnits(project, 'policies', [original, conflict]), 'policies');
});

it('selects roles, stages, verbs and points; deduplicates; keeps unknown expiry', () => {
  const config = configuration();
  config.roles.dispatcher = config.roles.coordinator;
  config.topology.coordinator = 'dispatcher';
  const scoped: Unit = { id: 'scoped', version: 1, kind: 'context', applies: { audience: 'coordination', stages: ['implementation'], verbs: ['board'] },
    deliver: [{ point: 'turn' }], params: { flag: { schema: z.boolean(), default: true } }, render: p => String(p.flag), until: { repository: 'owner/repo', number: 1 } };
  const resolve = (role: string, stage?: string, verb?: string, closedIssues?: string[]) => resolvePolicies(config, 'example', { role, stage, verb, closedIssues, point: 'turn' }, [scoped, scoped]);
  const addressed = { ...scoped, applies: { roles: ['dispatcher'] } };
  expect(resolvePolicies(config, 'example', { role: 'dispatcher', point: 'turn' }, [addressed])).toEqual(['true']);
  expect(resolvePolicies(config, 'example', { role: 'implementer', point: 'turn' }, [addressed])).toEqual([]);
  expect(resolve('dispatcher', 'implementation', 'board')).toEqual(['true']);
  expect(resolve('dispatcher', 'implementation', 'board', [])).toEqual(['true']);
  expect(resolve('dispatcher', 'implementation', 'board', ['owner/repo#1'])).toEqual([]);
  for (const args of [['implementer', 'implementation', 'board'], ['dispatcher'], ['dispatcher', 'review', 'board'], ['dispatcher', 'implementation'], ['dispatcher', 'implementation', 'other']]) {
    expect(resolve(args[0], args[1], args[2])).toEqual([]);
  }
  expect(resolvePolicies(config, 'example', { role: 'dispatcher', point: 'turn' })).toEqual([]);
  config.projects.example.priorities = ['ordinary'];
  expect(resolvePolicies(config, 'example', { role: 'unknown', point: 'turn', verb: 'board' })).toEqual([
    'steer-only-urgent: steer only for act on urgent tasks (none configured); queue everything else; steer interrupts in-flight tool calls.',
  ]);
});

it('delivers the same selected units in compact briefing, including disablement', async () => {
  const { briefingRules } = await import('../../src/bootstrap/briefing-rules.js');
  const { renderBriefing } = await import('../../src/bootstrap/render-briefing-compact.js');
  const config = configuration();
  for (const role of ['coordinator', 'supervisor']) {
    const source = startupContext(config, role, 'example');
    const output = renderBriefing(source, briefingRules(config, role, 'example', 'config.yaml'));
    for (const line of resolvePolicies(config, 'example', { role, point: 'briefing' })) expect(output).toContain(line);
  }
  config.projects.example.policies = { overrides: { 'bundle-small-tasks': { enabled: false } } };
  expect(briefingRules(config, 'supervisor', 'example', 'config.yaml').join('\n')).not.toContain('bundle-small-tasks:');
});

it('preserves decision reuse guidance and submitting-worker push guidance in both briefing formats', async () => {
  const { briefingRules } = await import('../../src/bootstrap/briefing-rules.js');
  const { renderBriefing } = await import('../../src/bootstrap/render-briefing-compact.js');
  const config = configuration();
  config.roles.reviewer.permissions.push('work.submit');
  for (const role of ['reviewer', 'acceptor', 'implementer']) {
    const source = startupContext(config, role, 'example');
    const compact = renderBriefing(source, briefingRules(config, role, 'example', 'config.yaml'));
    const line = JSON.parse(source).policies.find((value: string) => value.startsWith('ci-dispatch-before-wait:'));
    expect(compact).toContain(line);
    if (role === 'implementer') expect(line).toContain('Push; follow ci-status prerequisites and dispatch once');
    else {
      expect(line).toContain('Reuse exact-SHA CI at its configured stage; follow task-status prerequisites for your decision.');
      expect(line).not.toMatch(/push|dispatch once/i);
    }
  }
  delete config.projects.example.githubReadiness;
  expect(resolvePolicies(config, 'example', { role: 'implementer', point: 'briefing' }).join('\n')).toContain('Push; follow ci-status');
});

it('renders configured closed intents and urgent action delivery through policy units in every format', async () => {
  const [{ briefingRules }, { renderBriefing }, { renderBriefingDetails }] = await Promise.all([
    import('../../src/bootstrap/briefing-rules.js'),
    import('../../src/bootstrap/render-briefing-compact.js'),
    import('../../src/bootstrap/render-briefing.js'),
  ]);
  const config = configuration();
  config.projects.example.priorities = [{ name: 'critical', urgentMessages: true }];
  config.projects.example.communication.intents.act = 'do';
  config.projects.example.communication.intents.fyi = 'info';
  const parsed = parseConfig(config);
  const source = startupContext(parsed, 'implementer', 'example');
  const compact = renderBriefing(source, briefingRules(parsed, 'implementer', 'example', 'config.yaml'));
  for (const output of [source, compact, renderBriefingDetails(source)]) {
    expect(output).toContain('<alias> · <intent>: <text>');
    expect(output).toContain('do requires action');
    expect(output).toContain('info expects no action or reply');
    expect(output).toContain('steer only for do on urgent tasks (critical)');
    expect(output).toContain('no-duplicate-notices: send info');
  }
  config.projects.example.communication.intents.ask = 'do';
  expect(() => parseConfig(config)).toThrow('Intent names must be unique');
});
