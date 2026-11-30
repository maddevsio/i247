import { readTrackedConfig as fixture } from '../../src/config/tracked-config.js';
import { expect, it } from 'vitest';
import { parseConfig } from '../../src/config/config.js';
import { resolveHumanContact } from '../../src/config/human-contact.js';
import { startupContext, readStartupBriefing } from '../../src/bootstrap/bootstrap.js';
import * as briefingOutput from '../../src/bootstrap/render-briefing.js';
import { configuration } from '../fixtures/config-fixture.js';

it.each(['i247.yaml', 'i247.bootstrap.yaml', 'tests/fixtures/workflow-no-acceptor.yaml'])('renders canonical cold-start entry and human modes from %s without operational reads', file => {
  const config = fixture(file);
  const [projectId, project] = [[config.id, config] as const][0];
  for (const [roleId, role] of Object.entries(config.roles)) {
    const source = startupContext(config, roleId, projectId, file, undefined, false);
    const context = readStartupBriefing(source);
    expect(context.workflowEntry).toEqual(config.workflow?.entry ?? null);
    expect(context.executionTopology.entrypoint).toBe(config.topology.entrypoint);
    expect(context.humanContact).toBe(role.human);
    const text = briefingOutput.renderBriefingDetails(source);
    if (roleId === config.topology.entrypoint) expect(text).toContain(config.t3?.management
      ? 'T3 management opens the supervisor and coordinator'
      : 'preferred cold-start entrypoint');
    expect(text).toContain(role.human);
    expect(resolveHumanContact(config, roleId)).toBe(role.human);
  }
  if (projectId === 'compact') {
    expect(config.roles.lead.human).toBe('ask');
    expect(config.roles.builder.human).toBe('inform');
    expect(config.topology.entrypoint).toBe('lead');
    expect(project.workflow!.initial).toBe('build');
  } else {
    expect(config.roles.supervisor.human).toBe('ask');
    expect(config.roles.coordinator.human).toBe('inform');
    for (const role of ['implementer', 'reviewer']) expect(config.roles[role].human).toBe('none');
  }
});

it('keeps omitted entry explicit and defaults contact to none', () => {
  const config = configuration();
  delete config.roles.implementer.human;
  expect(resolveHumanContact(config, 'implementer')).toBe('none');
  const context = readStartupBriefing(startupContext(config, 'implementer', 'example'));
  expect(context.workflowEntry).toBeNull();
  expect(context.humanContact).toBe('none');
});

it.each(['inform', 'ask', 'none'] as const)('uses %s contact guidance independently of role permissions', human => {
  const config = configuration();
  config.roles.supervisor.human = human;
  const supervisor = readStartupBriefing(startupContext(config, 'supervisor', 'example'));
  expect(supervisor.communication).toContain(({ ask: 'Discuss product', inform: 'without waiting', none: 'never ask the user' })[human]);
  config.roles.implementer.human = human;
  const worker = readStartupBriefing(startupContext(config, 'implementer', 'example'));
  expect(worker.communication).toContain(({ ask: 'may ask the user', inform: 'cannot ask', none: 'never ask the user' })[human]);
});

it.each([
  ['entry.roles[0]', (entry: NonNullable<ReturnType<typeof configuration>['workflow']>['entry']) => { entry!.roles = ['missing']; }],
  ['entry.startsWith.feature', (entry: NonNullable<ReturnType<typeof configuration>['workflow']>['entry']) => { entry!.startsWith = { feature: 'missing' }; }],
] as const)('rejects unknown reference %s', (path, change) => {
  const config = fixture('tests/fixtures/configuration/legacy-i247.yaml');
  config.workflow!.entry = { roles: ['coordinator'], method: 'Approved task intake', startsWith: { feature: config.workflow!.initial } };
  change(config.workflow!.entry);
  expect(() => parseConfig(config)).toThrow(`$.workflow.${path}`);
});

it('rejects unsupported contact modes and empty entry methods', () => {
  const config = fixture('tests/fixtures/configuration/legacy-i247.yaml');
  expect(() => parseConfig({ ...config, roles: { ...config.roles, supervisor: { ...config.roles.supervisor, human: 'sometimes' } } })).toThrow('roles.supervisor.human');
  config.workflow!.entry = { roles: ['supervisor'], method: ' ' };
  expect(() => parseConfig(config)).toThrow('entry.method');
});


it.each(['none', 'inform', 'ask'] as const)('keeps the complete supervisor briefing consistent with %s', human => {
  const config = fixture('tests/fixtures/configuration/legacy-i247.yaml');
  config.roles.supervisor.human = human;
  delete config.supervision;
  const source = startupContext(config, 'supervisor', 'i247');
  const context = readStartupBriefing(source);
  const text = briefingOutput.renderBriefingDetails(source);
  const questions = human === 'ask' ? 'discuss product/technical questions with the owner' : 'route product/technical questions through the coordinator';
  expect(context.supervision?.duties).toContain(questions);
  expect(context.next).toContain(questions);
  for (const output of [source, text]) {
    expect(output).toContain(questions);
    if (human !== 'ask') {
      expect(output).not.toContain('discuss product/technical questions with the owner');
      expect(output).not.toMatch(/\bask owner\b/);
      expect(output).toContain('ask coordinator');
    }
    if (human === 'none') expect(output).not.toContain('send the owner one reminder line');
    else expect(output).toContain('send the owner one reminder line');
    if (human === 'inform') expect(output).toContain('inform the human owner without waiting for an answer');
  }
});
