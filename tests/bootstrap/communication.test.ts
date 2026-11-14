import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import catalog from '../../src/bootstrap/communication-rules.json' with { type: 'json' };
import * as bootstrap from '../../src/bootstrap/bootstrap.js';
import { parseConfig as validatedConfig } from '../../src/config/config.js';
import * as configFiles from '../../src/config/tracked-config.js';
import { renderBriefing as rendered } from '../../src/output/briefing.js';
import { configuration } from '../fixtures/fixture.js';

it('renders common and only applicable role rules in JSON and every text format', () => {
  const config = configuration();
  const { coordinator, ...otherRoles } = config.roles;
  config.roles = { ...otherRoles, dispatcher: coordinator };
  config.topology.coordinator = 'dispatcher';
  for (const role of Object.keys(config.roles)) {
    const source = bootstrap.startupContext(config, role, 'example');
    const status = JSON.parse(source);
    const kind = role === 'dispatcher' ? 'coordinator' : role;
    const expected = catalog.filter(rule => rule.appliesTo === 'all' || rule.appliesTo === kind);
    expect(status.communicationRules).toEqual(expected);
    const text = rendered(source);
    for (const rule of catalog) expect(text.split(rule.text).length - 1).toBe(expected.includes(rule) ? 1 : 0);
    for (const output of [source, text]) expect(output.split('docs/coordinator-entry.md#tool-cancellation')).toHaveLength(2);
    expect(text).toContain(`Communication languages: replies ${role === 'supervisor' ? 'ru' : 'en'}; agents en; artifacts en.`);
  }
});

it('resolves project defaults, role replies and agent-channel overrides independently', () => {
  const config = configuration();
  config.projects.example.language = 'fr';
  delete config.roles.acceptor.language;
  config.roles.implementer.language = 'de';
  config.roles.implementer.agentLanguage = 'pt-BR';
  config.roles.reviewer.language = 'ru';
  for (const [role, replies, agents] of [['implementer', 'de', 'pt-BR'], ['reviewer', 'ru', 'ru'], ['acceptor', 'fr', 'fr']]) {
    const source = bootstrap.startupContext(validatedConfig(config), role, 'example');
    expect(JSON.parse(source).communicationLanguages).toEqual({ replies, agents, artifacts: 'fr' });
    expect(rendered(source)).toContain(`Communication languages: replies ${replies}; agents ${agents}; artifacts fr.`);
  }
  const factory = configFiles.readTrackedConfig('config/i247.yaml');
  factory.projects.i247.operatingRules = []; // Language checks do not observe live expiry issues.
  const supervisor = 'mcp:launch:51a91f7773d646f6a7d0b59b7bade8fb994292e53b84429db664c699dbd09030';
  expect(factory.projects.i247.supervisor?.threadId).toBe(supervisor);
  expect(factory.projects.i247.deliveryAuthority?.threadId).toBe(supervisor);
  for (const role of Object.keys(factory.roles)) {
    const source = bootstrap.startupContext(factory, role, 'i247');
    if (role === 'coordinator') expect(rendered(source)).toContain(`threadId: ${supervisor}`);
    expect(JSON.parse(source).communicationLanguages).toEqual({
      replies: role === 'supervisor' ? 'ru' : 'en', agents: 'en', artifacts: 'en',
    });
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
  const files = ['README.md', 'AGENTS.md', ...['docs', 'examples', 'scripts', '.github', 'src'].flatMap(documents)
    .filter(path => path !== 'src/bootstrap/communication-rules.json')];
  for (const path of files) {
    const content = readFileSync(path, 'utf8').replace(/\s+/g, ' ');
    for (const rule of catalog) expect(content, `${rule.id} copied into ${path}`).not.toContain(rule.text);
  }
});

it('reserves steer for justified urgent cases and renders the canonical rule exactly once per role', () => {
  const rules = catalog.filter(rule => rule.id === 'queue');
  expect(rules).toHaveLength(1);
  const [rule] = rules;
  expect(rule.appliesTo).toBe('all');
  for (const phrase of ['justified as URGENT', 'owner stop', 'stop harm', 'time-critical correction',
    'unloading a clogged recipient queue', 'Everything else uses queue', 'interrupts in-flight tool calls']) {
    expect(rule.text).toContain(phrase);
  }
  const config = configuration();
  for (const role of Object.keys(config.roles)) {
    const source = bootstrap.startupContext(config, role, 'example');
    for (const output of [source, rendered(source)]) expect(output.split(rule.text)).toHaveLength(2);
  }
});

it('installs bounded silent send recovery in every role briefing and format', () => {
  const config = configuration();
  for (const role of Object.keys(config.roles)) {
    const source = bootstrap.startupContext(config, role, 'example');
    const hook = JSON.parse(source).communicationWorkaround;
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
  config.projects.example.priorities = ['critical', { name: 'ordinary', urgentMessages: false },
    { name: 'expedite', urgentMessages: true, rank: 50 }, { name: 'incident', urgentMessages: true, rank: 100 }];
  for (const role of Object.keys(config.roles)) {
    const source = bootstrap.startupContext(validatedConfig(config), role, 'example');
    const queue = JSON.parse(source).communicationRules.find((rule: { id: string }) => rule.id === 'queue');
    expect(queue.text).toContain('Messages assigning, unblocking or reporting on tasks with configured priorities incident, expedite also qualify as URGENT and may use steer.');
    expect(queue.text).not.toContain('critical');
    expect(queue.text).not.toContain('ordinary');
    expect(rendered(source).split(queue.text)).toHaveLength(2);
  }
});
