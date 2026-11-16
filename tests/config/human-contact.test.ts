import { readTrackedConfig as fixture } from '../../src/config/tracked-config.js';
import { expect, it } from 'vitest';
import { parseConfig } from '../../src/config/config.js';
import { resolveHumanContact } from '../../src/config/human-contact.js';
import { startupContext } from '../../src/bootstrap/bootstrap.js';
import * as briefingOutput from '../../src/bootstrap/render-briefing.js';
import { configuration } from '../fixtures/config-fixture.js';

it.each(['config/i247.yaml', 'examples/factory.yaml', 'tests/fixtures/workflow-no-acceptor.yaml'])('renders configured entry and human modes from %s without operational reads', file => {
  const config = fixture(file);
  const [projectId, project] = Object.entries(config.projects)[0];
  for (const [roleId, role] of Object.entries(config.roles)) {
    const source = startupContext(config, roleId, projectId);
    const context = JSON.parse(source);
    expect(context.workflowEntry).toEqual(project.workflow!.entry);
    expect(context.humanContact).toBe(role.human);
    const text = briefingOutput.renderBriefingDetails(source);
    expect(text).toContain(project.workflow!.entry!.method);
    expect(text).toContain(role.human);
    expect(resolveHumanContact(config, roleId)).toBe(role.human);
  }
  if (projectId === 'compact') {
    expect(config.roles.lead.human).toBe('ask');
    expect(config.roles.builder.human).toBe('inform');
    expect(project.workflow!.entry!.roles).toEqual(['lead', 'builder']);
    expect(project.workflow!.entry!.startsWith).toEqual({ maintenance: 'build' });
  } else {
    expect(config.roles.supervisor.human).toBe('ask');
    expect(config.roles.coordinator.human).toBe('inform');
    for (const role of ['implementer', 'reviewer', 'acceptor']) expect(config.roles[role].human).toBe('none');
  }
});

it('keeps omitted entry explicit and defaults contact to none', () => {
  const config = configuration();
  delete config.roles.implementer.human;
  expect(resolveHumanContact(config, 'implementer')).toBe('none');
  const context = JSON.parse(startupContext(config, 'implementer', 'example'));
  expect(context.workflowEntry).toBeNull();
  expect(context.humanContact).toBe('none');
});

it.each(['inform', 'ask', 'none'] as const)('uses %s contact guidance independently of role permissions', human => {
  const config = configuration();
  config.roles.supervisor.human = human;
  const supervisor = JSON.parse(startupContext(config, 'supervisor', 'example'));
  expect(supervisor.communication).toContain(human === 'ask' ? 'Discuss product' : human === 'inform' ? 'without waiting' : 'never ask the user');
  config.roles.implementer.human = human;
  const worker = JSON.parse(startupContext(config, 'implementer', 'example'));
  expect(worker.communication).toContain(human === 'ask' ? 'may ask the user' : human === 'inform' ? 'cannot ask' : 'never ask the user');
});

it.each([
  ['entry.roles[0]', (entry: NonNullable<ReturnType<typeof configuration>['projects'][string]['workflow']>['entry']) => { entry!.roles = ['missing']; }],
  ['entry.startsWith.feature', (entry: NonNullable<ReturnType<typeof configuration>['projects'][string]['workflow']>['entry']) => { entry!.startsWith = { feature: 'missing' }; }],
] as const)('rejects unknown reference %s', (path, change) => {
  const config = fixture('config/i247.yaml');
  change(config.projects.i247.workflow!.entry);
  expect(() => parseConfig(config)).toThrow(`projects.i247.workflow.${path}`);
});

it('rejects unsupported contact modes and empty entry methods', () => {
  const config = fixture('config/i247.yaml');
  expect(() => parseConfig({ ...config, roles: { ...config.roles, supervisor: { ...config.roles.supervisor, human: 'sometimes' } } })).toThrow('roles.supervisor.human');
  config.projects.i247.workflow!.entry!.method = ' ';
  expect(() => parseConfig(config)).toThrow('entry.method');
});


it.each(['none', 'inform', 'ask'] as const)('keeps the complete supervisor briefing consistent with %s', human => {
  const config = fixture('config/i247.yaml');
  config.roles.supervisor.human = human;
  delete config.projects.i247.supervision;
  const source = startupContext(config, 'supervisor', 'i247');
  const context = JSON.parse(source);
  const text = briefingOutput.renderBriefingDetails(source);
  const questions = human === 'ask' ? 'discuss product/technical questions with the owner' : 'route product/technical questions through the coordinator';
  expect(context.supervision.duties).toContain(questions);
  expect(context.next).toContain(questions);
  for (const output of [source, text]) {
    expect(output).toContain(questions);
    if (human !== 'ask') {
      expect(output).not.toContain('discuss product/technical questions with the owner');
      expect(output).not.toContain('ask owner');
      expect(output).toContain('ask coordinator');
    }
    if (human === 'none') expect(output).not.toContain('send the owner one reminder line');
    else expect(output).toContain('send the owner one reminder line');
    if (human === 'inform') expect(output).toContain('inform the human owner without waiting for an answer');
  }
});
