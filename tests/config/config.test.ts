import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { stringify } from 'yaml';
import * as ownerConfigFile from '../../src/config/config-file.js';
import * as ownerConfig from '../../src/config/config.js';
import { configuration } from '../fixtures/config-fixture.js';

it('rejects legacy tools configuration and unknown authorization permissions', () => {
  const config = configuration();
  const { permissions, ...role } = config.roles.implementer;
  expect(() => ownerConfig.parseConfig({ ...config, roles: { ...config.roles, implementer: { ...role, tools: permissions } } })).toThrow();
  expect(() => ownerConfig.capabilitySchema.parse('imaginary.endpoint')).toThrow();
  expect(ownerConfig.capabilitySchema.parse('github.update')).toBe('github.update');
});


it('rejects malformed YAML, unknown fields and empty project roots', () => {
  const directory = mkdtempSync(join(tmpdir(), 'factory-config-'));
  try {
    const path = join(directory, 'invalid.yaml');
    writeFileSync(path, 'version: [');
    expect(() => ownerConfigFile.loadConfig(path)).toThrow();
    writeFileSync(path, stringify({ ...configuration(), unexpected: true }));
    expect(() => ownerConfigFile.loadConfig(path)).toThrow();
    const config = configuration();
    config.projects.example.root = '';
    expect(() => ownerConfig.parseConfig(config)).toThrow();
  } finally {
    rmSync(directory, { recursive: true });
  }
});


it('resolves project roots against the YAML location or an explicit base directory', () => {
  const config = configuration();
  expect(config.projects.example.root).toBe(process.cwd());
  config.projects.example.root = 'target';
  config.projects.example.context = {};
  expect(ownerConfig.parseConfig(config, '/tmp/factory').projects.example.root).toBe('/tmp/factory/target');
});


it('validates optional delegated owner identity and scope as trusted configuration, not tool authority', () => {
  const config = configuration();
  const owner = config.projects.example.deliveryAuthority!;
  expect(ownerConfig.parseConfig(config).projects.example.deliveryAuthority).toEqual(owner);
  config.projects.example.deliveryAuthority = { ...owner, threadId: ` \t${owner.threadId}\n`, scope: `\n${owner.scope}  ` };
  expect(ownerConfig.parseConfig(config).projects.example.deliveryAuthority).toEqual(owner);
  for (const invalid of [{ ...owner, threadId: '' }, { ...owner, scope: '' },
    { ...owner, threadId: ' \t\n ' }, { ...owner, scope: ' \t\n ' },
    { ...owner, kind: 'human' }, { ...owner, bypass: true }]) {
    expect(() => ownerConfig.parseConfig({ ...config, projects: { example: { ...config.projects.example, deliveryAuthority: invalid } } })).toThrow();
  }
  delete config.projects.example.deliveryAuthority;
  expect(ownerConfig.parseConfig(config).projects.example.deliveryAuthority).toBeUndefined();
});


it('defaults omitted project language to English and validates explicit language tags', () => {
  const config = configuration();
  expect(config.projects.example.language).toBe('en');
  const project = { ...config.projects.example, language: undefined };
  expect(ownerConfig.parseConfig({ ...config, projects: { example: project } }).projects.example.language).toBe('en');
  for (const language of ['en', 'ru', 'pt-BR', 'zh-Hant']) {
    expect(ownerConfig.parseConfig({ ...config, projects: { example: { ...project, language } } }).projects.example.language).toBe(language);
  }
  for (const language of ['', ' ', 'english', 'en_US', 'en-', 'en; echo secret', 'a'.repeat(65), 42, null]) {
    expect(() => ownerConfig.parseConfig({ ...config, projects: { example: { ...project, language } } })).toThrow();
  }
});


it.each(['projects', 'profiles', 'roles'] as const)('requires a nonempty %s registry', (key) => {
  const config = configuration();
  config[key] = {};
  expect(() => ownerConfig.parseConfig(config)).toThrow('At least one');
});


it('loads configurable decision defaults, reserves human kind and rejects ambiguous roles or verdicts', () => {
  const config = configuration();
  const readiness = config.projects.example.githubReadiness!;
  const decision = { roles: ['reviewer'], criterion: 'TASK-REVIEW' };
  const raw = { ...config, projects: { example: { ...config.projects.example, githubReadiness: { ...readiness, decisions: { review: decision } } } } };
  expect(ownerConfig.parseConfig(raw).projects.example.githubReadiness!.decisions!.review).toMatchObject({ marker: 'Review', verdicts: { positive: 'approve', negative: 'changes' }, required: 'any', kind: 'agent', guidance: 'code-review', humanHandoff: false });
  expect(() => ownerConfig.parseConfig({ ...raw, projects: { example: { ...raw.projects.example, githubReadiness: { ...raw.projects.example.githubReadiness, decisions: { review: { ...decision, kind: 'human' } } } } } })).not.toThrow();
  for (const decisions of [
    { review: { ...decision, verdicts: { positive: 'yes', negative: 'yes' } } },
    { review: decision, acceptance: decision },
    { review: { ...decision, roles: ['reviewer', 'reviewer'] } },
  ]) expect(() => ownerConfig.parseConfig({ ...raw, projects: { example: { ...raw.projects.example, githubReadiness: { ...readiness, decisions } } } })).toThrow();
});


it('rejects dangling, duplicate and non-decision configured criteria', () => {
  const config = configuration();
  const settings = config.projects.example.githubReadiness!;
  for (const criterion of ['ABSENT', 'TASK-RESULT']) {
    settings.decisions!.acceptance.criterion = criterion;
    expect(() => ownerConfig.parseConfig(config)).toThrow('Decision criterion');
  }
  settings.decisions!.acceptance.criterion = 'TASK-REVIEW';
  expect(() => ownerConfig.parseConfig(config)).toThrow('Decision criteria must be unique');
});


it('requires configured decision outcomes before execution', () => {
  const config = configuration();
  delete config.projects.example.githubReadiness!.taskDefaults;
  expect(() => ownerConfig.parseConfig(config)).toThrow('Decision criterion');
});


it('validates profile launch settings without defaulting effort or filtering options', () => {
  const config = configuration();
  const profile = { provider: 'codex', model: 'model' };
  const withProfile = (value: unknown) => ({ ...config, profiles: { ...config.profiles, default: value } });
  expect(() => ownerConfig.parseConfig(withProfile(profile))).toThrow();
  const settings = { ...profile, effort: 'xhigh', options: { nested: { enabled: true }, count: 2 } };
  expect(ownerConfig.parseConfig(withProfile(settings)).profiles.default).toEqual(settings);
  for (const invalid of [{ ...profile, effort: '   ' }, { ...profile, effort: '' }, { ...profile, effort: 2 }, { ...settings, options: [] }, { ...settings, extra: true }]) {
    expect(() => ownerConfig.parseConfig(withProfile(invalid))).toThrow();
  }
});


it('validates the metadata body target and retains an explicit project override', () => {
  const config = configuration();
  config.projects.example.githubReadiness!.metadataBudgetBytes = 40000;
  expect(ownerConfig.parseConfig(config).projects.example.githubReadiness!.metadataBudgetBytes).toBe(40000);
  for (const metadataBudgetBytes of [0, -1, 61441, 65536, 1.5, '60000']) {
    expect(() => ownerConfig.parseConfig({ ...config, projects: { ...config.projects, example: { ...config.projects.example, githubReadiness: { ...config.projects.example.githubReadiness, metadataBudgetBytes } } } })).toThrow();
  }
});


it('defaults and validates the per-project GitHub reserve', () => {
  const config = configuration();
  expect(config.projects.example.capacity.github.reserve).toBe(1000);
  expect(ownerConfig.parseConfig({ ...config, projects: { example: { ...config.projects.example, capacity: undefined } } }).projects.example.capacity.github.reserve).toBe(1500);
  for (const reserve of [-1, 0.5, '1500']) {
    expect(() => ownerConfig.parseConfig({ ...config, projects: { example: { ...config.projects.example, capacity: { github: { reserve } } } } })).toThrow();
  }
  config.projects.example.capacity.github.reserve = 0;
  expect(ownerConfig.parseConfig(config).projects.example.capacity.github.reserve).toBe(0);

});


it('validates an ordered nonempty priority list and supplies compatible defaults', () => {
  const config = configuration();
  const project = config.projects.example;
  expect(ownerConfig.parseConfig({ ...config, projects: { example: { ...project, priorities: undefined } } }).projects.example.priorities).toEqual([{ name: 'critical', rank: 100, urgentMessages: true, blocksOtherDeliveries: true, ciPrecedence: true, useCapacityReserve: true }, { name: 'high', rank: 80 }, { name: 'medium', rank: 50 }, { name: 'low', rank: 20 }]);
  expect(ownerConfig.parseConfig({ ...config, projects: { example: { ...project, priorities: ['urgent', 'medium'] } } }).projects.example.priorities).toEqual(['urgent', 'medium']);
  for (const priorities of [[], ['high', 'high'], ['High'], ['priority:high']]) {
    expect(() => ownerConfig.parseConfig({ ...config, projects: { example: { ...project, priorities } } })).toThrow();
  }
});

it('rejects the retired supervising role with migration guidance', () => {
  const config = configuration();
  config.roles.root = config.roles.supervisor;
  expect(() => ownerConfig.parseConfig(config)).toThrow('Role root was renamed; use supervisor');
});

it('defaults CI policy for old installations and validates explicit capacity and modes', () => {
  const source = configuration();
  expect(ownerConfig.parseConfig({ ...source, projects: { example: { ...source.projects.example, ci: undefined } } }).projects.example.ci).toEqual({ runners: 1, precedence: 'always', staleQueuedMinutes: 60, localCheck: 'full' });
  for (const ci of [{ runners: 0 }, { runners: 1.5 }, { precedence: 'sometimes' }, { localCheck: 'skip' }, { staleQueuedMinutes: 0 }, { staleQueuedMinutes: -1 }, { staleQueuedMinutes: 1.5 }]) {
    expect(() => ownerConfig.parseConfig({ ...source, projects: { example: { ...source.projects.example, ci } } })).toThrow();
  }
  expect(ownerConfig.parseConfig({ ...source, projects: { example: { ...source.projects.example, ci: { runners: 2, precedence: 'cancel-when-saturated', staleQueuedMinutes: 60, localCheck: 'quick' } } } }).projects.example.ci.runners).toBe(2);
});

it('validates the optional urgent message priority privilege', () => {
  const config = configuration();
  for (const urgentMessages of [true, false]) {
    config.projects.example.priorities = [{ name: 'expedite', urgentMessages }];
    expect(ownerConfig.parseConfig(config).projects.example.priorities).toEqual([{ name: 'expedite', urgentMessages }]);
  }
  for (const urgentMessages of ['true', 1, null]) {
    expect(() => ownerConfig.parseConfig({ ...config, projects: { example: { ...config.projects.example, priorities: [{ name: 'expedite', urgentMessages }] } } })).toThrow();
  }
});
