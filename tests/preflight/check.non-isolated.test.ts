import { expect, it } from 'vitest';
import { renameRoles } from '../fixtures/role-capability-fixture.js';
import { readTrackedConfig } from '../../src/config/tracked-config.js';
import { preflightExpectations } from '../../src/preflight/expectations.js';
import { checkPreflight, renderPreflightCheck } from '../../src/preflight/check.js';

const config = readTrackedConfig('tests/fixtures/workflow-no-acceptor.yaml');
const expected = preflightExpectations(config, 'builder', 'compact', 'fixture.yaml');
const good = [...expected.files, ...expected.expected.map(verb => `i247 ${verb}`), 'Ask lead when blocked; inform the user after publication.'].join('\n');

it('passes a configured checklist and reports every observed category', () => {
  expect(checkPreflight(good, expected).pass).toBe(true);
  expect(renderPreflightCheck(checkPreflight(good, expected))).toContain('plan: PASS');
  const bad = good.replace('i247 ci-status', '') + '\ni247 deliver\ni247 nonexistent\nextra.md\nask user for permission\ncontact reviewer';
  expect(checkPreflight(bad, expected)).toEqual({
    missing: ['command i247 ci-status'], forbidden: ['deliver'], unknown: ['nonexistent'],
    extraReading: ['extra.md'], wrongContact: ['ask user', 'contact reviewer'], pass: false,
  });
  expect(renderPreflightCheck(checkPreflight(bad, expected))).toContain('plan: FINDINGS');
});

it('resolves decision and coordinator steps from fixture ownership instead of role names', () => {
  expect(preflightExpectations(config, 'inspector', 'compact', 'fixture.yaml').expected).toContain('decide');
  expect(preflightExpectations(config, 'lead', 'compact', 'fixture.yaml').expected).toEqual(['briefing', 'task-status', 'deliver', 'board', 'task-assign']);
  const inspector = preflightExpectations(config, 'inspector', 'compact', 'fixture.yaml');
  expect(checkPreflight('never ask the user; notify human owner', inspector).wrongContact).toEqual(['notify human owner']);
  const lead = preflightExpectations(config, 'lead', 'compact', 'fixture.yaml');
  expect(checkPreflight('ask owner; contact operator', lead).wrongContact).toEqual(['contact operator']);
});

it('requires declared reading and handles installed CLI paths and duplicate findings', () => {
  const live = readTrackedConfig('i247.yaml');
  const impl = preflightExpectations(live, 'implementer', 'i247', 'i247.yaml');
  const report = checkPreflight("'/runtime/bin/i247' task-status\ni247 deliver\ni247 deliver\ni247 nonsense\ni247 nonsense\nextra.ts\nextra.ts", impl);
  expect(report.missing).toContain('read docs/worker-protocol.md');
  expect(report.missing).not.toContain('command i247 task-status');
  expect(report.forbidden).toEqual(['deliver']);
  expect(report.unknown).toEqual(['nonsense']);
  expect(report.extraReading).toEqual(['extra.ts']);
});

it('uses configured decision purposes and supports projects without a workflow', () => {
  const live = readTrackedConfig('tests/fixtures/configuration/legacy-i247.yaml');
  expect(preflightExpectations(live, 'reviewer', 'i247', 'i247.yaml').expected).toContain('review');
  const planner = preflightExpectations(live, 'coordinator', 'i247', 'i247.yaml');
  const plan = [...planner.files, ...planner.expected.map(verb => `i247 ${verb}`)].join('\n');
  expect(checkPreflight(plan, planner).pass).toBe(true);
  expect(checkPreflight(plan + '\nask supervisor', planner).pass).toBe(true);
  expect(checkPreflight(plan + '\nask reviewer', planner).wrongContact).toEqual(['ask reviewer']);
  const renamed = structuredClone(live);
  delete renamed.scheduling;
  renameRoles(renamed, { supervisor: 'observer', coordinator: 'planner' });
  const renamedPlanner = preflightExpectations(renamed, 'planner', 'i247', 'i247.yaml');
  expect(checkPreflight('ask observer; ask supervisor', renamedPlanner).wrongContact).toEqual(['ask supervisor']);
  renamed.roles.secondObserver = renamed.roles.observer;
  renamed.topology.actors = { ...renamed.topology.actors, secondObserver: { placement: 'standalone' } };
  expect(checkPreflight('ask observer', preflightExpectations(renamed, 'planner', 'i247', 'i247.yaml')).wrongContact).toEqual(['ask observer']);
  const project = live;
  project.workflow!.stages.review.owner = { decision: 'acceptance' };
  project.githubReadiness!.decisions!.acceptance = { ...project.githubReadiness!.decisions!.review, roles: ['acceptor'] };
  expect(preflightExpectations(live, 'acceptor', 'i247', 'i247.yaml').expected).toContain('decide');
  delete project.workflow;
  expect(preflightExpectations(live, 'implementer', 'i247', 'i247.yaml').stages).toEqual([]);
  expect(() => preflightExpectations(live, 'absent', 'i247', 'i247.yaml')).toThrow('Unknown role');
});
