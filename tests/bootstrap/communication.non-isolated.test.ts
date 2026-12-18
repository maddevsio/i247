import { communicationRules } from '../../src/bootstrap/communication.js';
import { startupInputs } from '../../src/bootstrap/project.js';
import { renameRoles } from '../fixtures/role-capability-fixture.js';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import catalog from '../../src/bootstrap/communication-rules.json' with { type: 'json' };
import * as bootstrap from '../../src/bootstrap/bootstrap.js';
import { parseConfig as validatedConfig } from '../../src/config/config.js';
import * as configFiles from '../../src/config/tracked-config.js';
import { renderBriefingDetails as rendered } from '../../src/bootstrap/render-briefing.js';
import { configuration } from '../fixtures/fixture.js';

it('renders common and only applicable role rules in JSON and every text format', () => {
  const config = configuration();
  renameRoles(config, { coordinator: 'dispatcher' });
  for (const role of Object.keys(config.roles)) {
    const source = bootstrap.startupContext(config, role, 'example', undefined, undefined, false, { backend: 't3', sessionId: 'test-caller' });
    const status = bootstrap.readStartupBriefing(source);
    const kind = role === 'dispatcher' ? 'coordinator' : role;
    const renderedRules = catalog.map(rule => ({ ...rule, text: rule.text.replace('<relay-destinations>', 'Confirm the registered recipient for dispatcher before sending.') }));
    const expected = renderedRules.filter(rule => rule.appliesTo === 'all' || rule.appliesTo === kind);
    expect(status.communicationRules).toEqual(expected);
    const text = rendered(source);
    for (const rule of renderedRules) expect(text.split(rule.text).length - 1).toBe(expected.includes(rule) ? 1 : 0);
    for (const output of [source, text]) expect(output.split('docs/coordinator-entry.md#tool-cancellation')).toHaveLength(2);
    expect(text).toContain(`Communication languages: replies ${role === 'supervisor' ? 'ru' : 'en'}; agents en; artifacts en.`);
  }
});

it('resolves project defaults, role replies and agent-channel overrides independently', () => {
  const config = configuration();
  config.language = 'fr';
  delete config.roles.acceptor.language;
  config.roles.implementer.language = 'de';
  config.roles.implementer.agentLanguage = 'pt-BR';
  config.roles.reviewer.language = 'ru';
  for (const [role, replies, agents] of [['implementer', 'de', 'pt-BR'], ['reviewer', 'ru', 'ru'], ['acceptor', 'fr', 'fr']]) {
    expect(communicationRules(startupInputs(validatedConfig(config), role, 'example')).communicationLanguages)
      .toEqual({ replies, agents, artifacts: 'fr' });
  }
  const factory = configFiles.readTrackedConfig('tests/fixtures/factory.yaml');
  factory.operatingRules = []; // Language checks do not observe live expiry issues.
  const supervisor = 'mcp:launch:51a91f7773d646f6a7d0b59b7bade8fb994292e53b84429db664c699dbd09030';
  expect(factory.supervisor?.threadId).toBe(supervisor);
  expect(factory.deliveryAuthority?.threadId).toBe(supervisor);
  const source = bootstrap.startupContext(factory, 'coordinator', 'i247', undefined, undefined, false);
  expect(rendered(source)).toContain(`registered supervisor session ${supervisor}`);
  for (const role of Object.keys(factory.roles)) {
    expect(communicationRules(startupInputs(factory, role, 'i247')).communicationLanguages)
      .toEqual({ replies: role === 'supervisor' ? 'ru' : 'en', agents: 'en', artifacts: 'en' });
  }
});

it('validates optional role language tags with the same constraints as project language', () => {
  for (const field of ['language', 'agentLanguage']) {
    for (const value of ['en', 'ru', 'zh-Hant']) {
      const config = configuration();
      Object.assign(config.roles.implementer, { [field]: value });
      expect(validatedConfig(config).roles.implementer).toHaveProperty(field, value);
    }
    for (const value of ['', 'english', 'en_US', null, 42]) {
      const config = configuration();
      Object.assign(config.roles.implementer, { [field]: value });
      expect(() => validatedConfig(config)).toThrow();
    }
  }
});

function documents(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? documents(path) : [path];
  });
}

it('keeps canonical rule text out of other documents, scripts and prompt templates', () => {
  const files = ['README.md', 'AGENTS.md', 'i247.bootstrap.yaml', ...['docs', 'scripts', '.github', 'src'].flatMap(documents)
    .filter(path => path !== 'src/bootstrap/communication-rules.json')];
  for (const path of files) {
    const content = readFileSync(path, 'utf8').replace(/\s+/g, ' ');
    for (const rule of catalog) expect(content, `${rule.id} copied into ${path}`).not.toContain(rule.text);
  }
});

it('installs bounded silent send recovery in every role briefing and format', () => {
  const config = configuration();
  for (const role of Object.keys(config.roles)) {
    const source = bootstrap.startupContext(config, role, 'example', undefined, undefined, false, { backend: 't3', sessionId: 'test-caller' });
    const hook = bootstrap.readStartupBriefing(source).communicationWorkaround;
    for (const phrase of ['stable clientRequestId on every initial t3_thread_send',
      'If the original send had no clientRequestId, never retry it; report delivery unknown',
      'send that had a clientRequestId', 'retry once silently', 'identical arguments and clientRequestId',
      'Do not report the first failure', 'Report only a second failure', 'both tool item IDs',
      'delivery unknown', 'do not retry again', 'owner stop/pause always takes precedence']) {
      expect(hook).toContain(phrase);
    }
    expect(rendered(source)).toContain(hook);
  }
});

it('derives urgent task message guidance from priority flags for every role and format', () => {
  const config = configuration();
  config.priorities = ['critical', { name: 'ordinary', urgentMessages: false },
    { name: 'expedite', urgentMessages: true, rank: 50 }, { name: 'incident', urgentMessages: true, rank: 100 }];
  for (const role of Object.keys(config.roles)) {
    const source = bootstrap.startupContext(validatedConfig(config), role, 'example', undefined, undefined, false);
    const queue = bootstrap.readStartupBriefing(source).policies.find(line => line.startsWith('steer-only-urgent:'))!;
    expect(queue).toContain('steer only for act on urgent tasks (incident, expedite)');
    expect(rendered(source).split(queue)).toHaveLength(2);
  }
});

it('requests coordinator evidence when no workflow entry or coordinating role exists', () => {
  const config = configuration();
  delete config.workflow;
  for (const role of Object.values(config.roles)) {
    role.permissions = role.permissions.filter(permission => permission !== 'task.assign');
  }
  const context = startupInputs(config, 'supervisor', config.id);
  expect(communicationRules(context).communicationRules.find(rule => rule.id === 'relay')?.text)
    .toContain('Confirm the registered coordinator recipient before sending.');
});
