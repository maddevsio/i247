import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { stringify } from 'yaml';
import { loadConfig } from '../src/config-file.js';
import { capabilitySchema, parseConfig } from '../src/config.js';
import type { FactoryConfig } from '../src/config.js';

function configuration(): FactoryConfig {
  const config = loadConfig('examples/factory.yaml');
  delete config.projects.sample.operatingRules;
  return config;
}

describe('configuration', () => {
  it('rejects legacy tools configuration and unknown authorization permissions', () => {
    const config = configuration();
    const { permissions, ...role } = config.roles.implementer;
    expect(() => parseConfig({ ...config, roles: { ...config.roles, implementer: { ...role, tools: permissions } } })).toThrow();
    expect(() => capabilitySchema.parse('imaginary.endpoint')).toThrow();
    expect(capabilitySchema.parse('github.update')).toBe('github.update');
  });

  it('rejects malformed YAML, unknown fields and empty project roots', () => {
    const directory = mkdtempSync(join(tmpdir(), 'factory-config-'));
    try {
      const path = join(directory, 'invalid.yaml');
      writeFileSync(path, 'version: [');
      expect(() => loadConfig(path)).toThrow();
      writeFileSync(path, stringify({ ...configuration(), unexpected: true }));
      expect(() => loadConfig(path)).toThrow();
      const config = configuration();
      config.projects.sample.root = '';
      expect(() => parseConfig(config)).toThrow();
    } finally {
      rmSync(directory, { recursive: true });
    }
  });

  it('resolves project roots against the YAML location or an explicit base directory', () => {
    const config = configuration();
    expect(config.projects.sample.root).toBe(process.cwd());
    config.projects.sample.root = 'target';
    config.projects.sample.context = {};
    expect(parseConfig(config, '/tmp/factory').projects.sample.root).toBe('/tmp/factory/target');
  });

  it('validates optional delegated owner identity and scope as trusted configuration, not tool authority', () => {
    const config = configuration();
    const owner = config.projects.sample.deliveryAuthority!;
    expect(parseConfig(config).projects.sample.deliveryAuthority).toEqual(owner);
    config.projects.sample.deliveryAuthority = { ...owner, threadId: ` \t${owner.threadId}\n`, scope: `\n${owner.scope}  ` };
    expect(parseConfig(config).projects.sample.deliveryAuthority).toEqual(owner);
    for (const invalid of [{ ...owner, threadId: '' }, { ...owner, scope: '' },
      { ...owner, threadId: ' \t\n ' }, { ...owner, scope: ' \t\n ' },
      { ...owner, kind: 'human' }, { ...owner, bypass: true }]) {
      expect(() => parseConfig({ ...config, projects: { sample: { ...config.projects.sample, deliveryAuthority: invalid } } })).toThrow();
    }
    delete config.projects.sample.deliveryAuthority;
    expect(parseConfig(config).projects.sample.deliveryAuthority).toBeUndefined();
  });

  it('defaults omitted project language to English and validates explicit language tags', () => {
    const config = configuration();
    expect(config.projects.sample.language).toBe('en');
    const project = { ...config.projects.sample, language: undefined };
    expect(parseConfig({ ...config, projects: { sample: project } }).projects.sample.language).toBe('en');
    for (const language of ['en', 'ru', 'pt-BR', 'zh-Hant']) {
      expect(parseConfig({ ...config, projects: { sample: { ...project, language } } }).projects.sample.language).toBe(language);
    }
    for (const language of ['', ' ', 'english', 'en_US', 'en-', 'en; echo secret', 'a'.repeat(65), 42, null]) {
      expect(() => parseConfig({ ...config, projects: { sample: { ...project, language } } })).toThrow();
    }
  });

  it.each(['projects', 'profiles', 'roles'] as const)('requires a nonempty %s registry', (key) => {
    const config = configuration();
    config[key] = {};
    expect(() => parseConfig(config)).toThrow('At least one');
  });

  it.each([
    ['profile', (config: FactoryConfig) => { config.roles.implementer.profile = 'absent'; }],
    ['coordinator role', (config: FactoryConfig) => { config.topology.coordinator = 'absent'; }],
    ['observer role', (config: FactoryConfig) => { config.topology.observers = ['absent']; }],
  ] as const)('rejects a dangling %s reference', (label, mutate) => {
    const config = configuration();
    mutate(config);
    expect(() => parseConfig(config)).toThrow(`Unknown ${label}`);
  });

  it('does not resolve inherited object properties as references', () => {
    const config = configuration();
    config.roles.implementer.profile = 'constructor';
    expect(() => parseConfig(config)).toThrow('Unknown profile');
  });

  it.each([
    ['Permissions', (config: FactoryConfig) => { config.roles.observer.permissions.push('capacity.snapshot'); }],
    ['Observers', (config: FactoryConfig) => { config.topology.observers.push('observer'); }],
  ] as const)('rejects duplicate %s', (message, mutate) => {
    const config = configuration();
    mutate(config);
    expect(() => parseConfig(config)).toThrow(message);
  });

  it.each(['github.decision', 'verification.run', 'work.submit', 'review.record', 'acceptance.record'] as const)('rejects specialist capability %s for a renamed coordinator', (capability) => {
    const config = configuration();
    config.roles.dispatcher = config.roles.coordinator;
    delete config.roles.coordinator;
    config.topology.coordinator = 'dispatcher';
    config.roles.dispatcher.permissions.push(capability);
    expect(() => parseConfig(config)).toThrow('Coordinator cannot');
  });

  it.each(['check;touch', '--eval', '../outside', 'check other'])('rejects non-identifier verification target %s', target => {
    const config = configuration();
    config.projects.sample.verification!.quality.target = target;
    expect(() => parseConfig(config)).toThrow();
  });

  it.each([0, 1200001])('rejects unbounded verification timeout %s', timeoutMs => {
    const config = configuration();
    config.projects.sample.verification!.quality.timeoutMs = timeoutMs;
    expect(() => parseConfig(config)).toThrow();
  });

  it.each(['github.update', 'verification.run'] as const)('rejects unsupported observer capability %s', (capability) => {
    const config = configuration();
    config.roles.observer.permissions.push(capability);
    expect(() => parseConfig(config)).toThrow('Observer supports capacity only');
  });

});

it('loads configurable decision defaults, reserves human kind and rejects ambiguous roles or verdicts', () => {
  const config = configuration();
  const readiness = config.projects.sample.githubReadiness!;
  const decision = { roles: ['reviewer'], criterion: 'TASK-REVIEW' };
  const raw = { ...config, projects: { sample: { ...config.projects.sample, githubReadiness: { ...readiness, decisions: { review: decision } } } } };
  expect(parseConfig(raw).projects.sample.githubReadiness!.decisions!.review).toMatchObject({ marker: 'Review', verdicts: { positive: 'approve', negative: 'changes' }, required: 'any', kind: 'agent', guidance: 'code-review', humanHandoff: false });
  expect(() => parseConfig({ ...raw, projects: { sample: { ...raw.projects.sample, githubReadiness: { ...raw.projects.sample.githubReadiness, decisions: { review: { ...decision, kind: 'human' } } } } } })).not.toThrow();
  for (const decisions of [
    { review: { ...decision, verdicts: { positive: 'yes', negative: 'yes' } } },
    { review: decision, acceptance: decision },
    { review: { ...decision, roles: ['reviewer', 'reviewer'] } },
  ]) expect(() => parseConfig({ ...raw, projects: { sample: { ...raw.projects.sample, githubReadiness: { ...readiness, decisions } } } })).toThrow();
});

it('rejects dangling, duplicate and non-decision configured criteria', () => {
  const config = configuration();
  const settings = config.projects.sample.githubReadiness!;
  for (const criterion of ['ABSENT', 'TASK-RESULT']) {
    settings.decisions!.acceptance.criterion = criterion;
    expect(() => parseConfig(config)).toThrow('Decision criterion');
  }
  settings.decisions!.acceptance.criterion = 'TASK-REVIEW';
  expect(() => parseConfig(config)).toThrow('Decision criteria must be unique');
});

it('requires configured decision outcomes before execution', () => {
  const config = configuration();
  delete config.projects.sample.githubReadiness!.taskDefaults;
  expect(() => parseConfig(config)).toThrow('Decision criterion');
});

it('validates profile launch settings without defaulting effort or filtering options', () => {
  const config = configuration();
  const profile = { provider: 'codex', model: 'model' };
  const withProfile = (value: unknown) => ({ ...config, profiles: { ...config.profiles, default: value } });
  expect(parseConfig(withProfile(profile)).profiles.default).toEqual(profile);
  const settings = { ...profile, effort: 'xhigh', options: { nested: { enabled: true }, count: 2 } };
  expect(parseConfig(withProfile(settings)).profiles.default).toEqual(settings);
  for (const invalid of [{ ...profile, effort: '' }, { ...profile, effort: 2 }, { ...profile, options: [] }, { ...profile, extra: true }]) {
    expect(() => parseConfig(withProfile(invalid))).toThrow();
  }
});

it('validates the metadata body target and retains an explicit project override', () => {
  const config = configuration();
  config.projects.sample.githubReadiness!.metadataBudgetBytes = 40000;
  expect(parseConfig(config).projects.sample.githubReadiness!.metadataBudgetBytes).toBe(40000);
  for (const metadataBudgetBytes of [0, -1, 61441, 65536, 1.5, '60000']) {
    expect(() => parseConfig({ ...config, projects: { ...config.projects, sample: { ...config.projects.sample, githubReadiness: { ...config.projects.sample.githubReadiness, metadataBudgetBytes } } } })).toThrow();
  }
});

it('defaults and validates the per-project GitHub reserve', () => {
  const config = configuration();
  expect(config.projects.sample.capacity.github.reserve).toBe(1000);
  expect(parseConfig({ ...config, projects: { sample: { ...config.projects.sample, capacity: undefined } } }).projects.sample.capacity.github.reserve).toBe(1500);
  for (const reserve of [-1, 0.5, '1500']) {
    expect(() => parseConfig({ ...config, projects: { sample: { ...config.projects.sample, capacity: { github: { reserve } } } } })).toThrow();
  }
  config.projects.sample.capacity.github.reserve = 0;
  expect(parseConfig(config).projects.sample.capacity.github.reserve).toBe(0);

});

it('validates an ordered nonempty priority list and supplies compatible defaults', () => {
  const config = configuration();
  const project = config.projects.sample;
  expect(parseConfig({ ...config, projects: { sample: { ...project, priorities: undefined } } }).projects.sample.priorities).toEqual([{ name: 'critical', rank: 100, blocksOtherDeliveries: true, ciPrecedence: true, useCapacityReserve: true }, { name: 'high', rank: 80 }, { name: 'medium', rank: 50 }, { name: 'low', rank: 20 }]);
  expect(parseConfig({ ...config, projects: { sample: { ...project, priorities: ['urgent', 'medium'] } } }).projects.sample.priorities).toEqual(['urgent', 'medium']);
  for (const priorities of [[], ['high', 'high'], ['High'], ['priority:high']]) {
    expect(() => parseConfig({ ...config, projects: { sample: { ...project, priorities } } })).toThrow();
  }
});
