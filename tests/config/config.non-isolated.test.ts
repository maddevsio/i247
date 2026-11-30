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
    config.root = '';
    expect(() => ownerConfig.parseConfig(config)).toThrow();
  } finally {
    rmSync(directory, { recursive: true });
  }
});


it('resolves project roots against the YAML location or an explicit base directory', () => {
  const config = configuration();
  expect(config.root).toBe(process.cwd());
  config.root = 'target';
  config.context = {};
  expect(ownerConfig.parseConfig(config, '/tmp/factory').root).toBe('/tmp/factory/target');
});


it('validates optional delegated owner identity and scope as trusted configuration, not tool authority', () => {
  const config = configuration();
  const owner = config.deliveryAuthority!;
  expect(ownerConfig.parseConfig(config).deliveryAuthority).toEqual(owner);
  config.deliveryAuthority = { ...owner, threadId: ` \t${owner.threadId}\n`, scope: `\n${owner.scope}  ` };
  expect(ownerConfig.parseConfig(config).deliveryAuthority).toEqual(owner);
  for (const invalid of [{ ...owner, threadId: '' }, { ...owner, scope: '' },
    { ...owner, threadId: ' \t\n ' }, { ...owner, scope: ' \t\n ' },
    { ...owner, kind: 'human' }, { ...owner, bypass: true }]) {
    expect(() => ownerConfig.parseConfig({ ...config,  ...{ ...config, deliveryAuthority: invalid } , id: "example"})).toThrow();
  }
  delete config.deliveryAuthority;
  expect(ownerConfig.parseConfig(config).deliveryAuthority).toBeUndefined();
});


it('defaults omitted project language to English and validates explicit language tags', () => {
  const config = configuration();
  expect(config.language).toBe('en');
  const project = { ...config, language: undefined };
  expect(ownerConfig.parseConfig({ ...config,  ...project , id: "example"}).language).toBe('en');
  for (const language of ['en', 'ru', 'pt-BR', 'zh-Hant']) {
    expect(ownerConfig.parseConfig({ ...config,  ...{ ...project, language } , id: "example"}).language).toBe(language);
  }
  for (const language of ['', ' ', 'english', 'en_US', 'en-', 'en; echo secret', 'a'.repeat(65), 42, null]) {
    expect(() => ownerConfig.parseConfig({ ...config,  ...{ ...project, language } , id: "example"})).toThrow();
  }
});


it.each(['profiles', 'roles'] as const)('requires a nonempty %s registry', (key) => {
  const config = configuration();
  config[key] = {};
  expect(() => ownerConfig.parseConfig(config)).toThrow('At least one');
});


it('loads configurable decision defaults, reserves human kind and rejects ambiguous roles or verdicts', () => {
  const config = configuration();
  const readiness = config.githubReadiness!;
  const decision = { roles: ['reviewer'], criterion: 'TASK-REVIEW' };
  const raw = { ...config,  ...{ ...config, githubReadiness: { ...readiness, decisions: { review: decision } } } , id: "example"};
  expect(ownerConfig.parseConfig(raw).githubReadiness!.decisions!.review).toMatchObject({ marker: 'Review', verdicts: { positive: 'approve', negative: 'changes' }, required: 'any', kind: 'agent', guidance: 'code-review', humanHandoff: false });
  expect(() => ownerConfig.parseConfig({ ...raw,  ...{ ...raw, githubReadiness: { ...raw.githubReadiness, decisions: { review: { ...decision, kind: 'human' } } } } , id: "example"})).not.toThrow();
  for (const decisions of [
    { review: { ...decision, verdicts: { positive: 'yes', negative: 'yes' } } },
    { review: decision, acceptance: decision },
    { review: { ...decision, roles: ['reviewer', 'reviewer'] } },
  ]) expect(() => ownerConfig.parseConfig({ ...raw,  ...{ ...raw, githubReadiness: { ...readiness, decisions } } , id: "example"})).toThrow();
});


it('rejects dangling, duplicate and non-decision configured criteria', () => {
  const config = configuration();
  const settings = config.githubReadiness!;
  for (const criterion of ['ABSENT', 'TASK-IMPL']) {
    settings.decisions!.acceptance.criterion = criterion;
    expect(() => ownerConfig.parseConfig(config)).toThrow('Decision criterion');
  }
  settings.decisions!.acceptance.criterion = 'TASK-REVIEW';
  expect(() => ownerConfig.parseConfig(config)).toThrow('Decision criteria must be unique');
});


it('requires configured decision outcomes before execution', () => {
  const config = configuration();
  delete config.githubReadiness!.taskDefaults;
  expect(() => ownerConfig.parseConfig(config)).toThrow('Decision criterion');
});


it('validates profile launch settings without defaulting effort or filtering options', () => {
  const config = configuration();
  const profile = { provider: 'codex', model: 'model' };
  const withProfile = (value: unknown) => ({ ...config, profiles: { ...config.profiles, default: value } });
  expect(ownerConfig.parseConfig(withProfile(profile)).profiles.default).toEqual(profile);
  const settings = { ...profile, effort: 'xhigh', options: { nested: { enabled: true }, count: 2 } };
  expect(ownerConfig.parseConfig(withProfile(settings)).profiles.default).toEqual(settings);
  for (const invalid of [{ ...profile, effort: '   ' }, { ...profile, effort: '' }, { ...profile, effort: 2 }, { ...settings, options: [] }, { ...settings, extra: true }]) {
    expect(() => ownerConfig.parseConfig(withProfile(invalid))).toThrow();
  }
});


it('validates the metadata body target and retains an explicit project override', () => {
  const config = configuration();
  config.githubReadiness!.metadataBudgetBytes = 40000;
  expect(ownerConfig.parseConfig(config).githubReadiness!.metadataBudgetBytes).toBe(40000);
  for (const metadataBudgetBytes of [0, -1, 61441, 65536, 1.5, '60000']) {
    expect(() => ownerConfig.parseConfig({ ...config, githubReadiness: { ...config.githubReadiness, metadataBudgetBytes } })).toThrow();
  }
});


it('defaults and validates the per-project GitHub reserve', () => {
  const config = configuration();
  expect(config.capacity.github.reserve).toBe(1000);
  expect(ownerConfig.parseConfig({ ...config,  ...{ ...config, capacity: undefined } , id: "example"}).capacity.github.reserve).toBe(1500);
  for (const reserve of [-1, 0.5, '1500']) {
    expect(() => ownerConfig.parseConfig({ ...config,  ...{ ...config, capacity: { github: { reserve } } } , id: "example"})).toThrow();
  }
  config.capacity.github.reserve = 0;
  expect(ownerConfig.parseConfig(config).capacity.github.reserve).toBe(0);

});


it('validates an ordered nonempty priority list and supplies compatible defaults', () => {
  const config = configuration();
  const project = config;
  expect(ownerConfig.parseConfig({ ...config,  ...{ ...project, priorities: undefined } , id: "example"}).priorities).toEqual([{ name: 'critical', rank: 100, urgentMessages: true, blocksOtherDeliveries: true, ciPrecedence: true, useCapacityReserve: true }, { name: 'high', rank: 80 }, { name: 'medium', rank: 50 }, { name: 'low', rank: 20 }]);
  expect(ownerConfig.parseConfig({ ...config,  ...{ ...project, priorities: ['urgent', 'medium'] } , id: "example"}).priorities).toEqual(['urgent', 'medium']);
  for (const priorities of [[], ['high', 'high'], ['High'], ['priority:high']]) {
    expect(() => ownerConfig.parseConfig({ ...config,  ...{ ...project, priorities } , id: "example"})).toThrow();
  }
});

it('rejects the retired supervising role with migration guidance', () => {
  const config = configuration();
  config.roles.root = config.roles.supervisor;
  expect(() => ownerConfig.parseConfig(config)).toThrow('Role root was renamed; use supervisor');
});

it('defaults CI policy for old installations and validates explicit capacity and modes', () => {
  const source = configuration();
  expect(ownerConfig.parseConfig({ ...source, ci: undefined }).ci).toEqual({
    runners: 1, precedence: 'always', staleQueuedMinutes: 60, localCheck: 'full',
    waitInitialMs: 15000, waitMaxMs: 60000, waitTimeoutMs: 1800000,
  });
  for (const ci of [{ runners: 0 }, { runners: 1.5 }, { precedence: 'sometimes' }, { localCheck: 'skip' }, { staleQueuedMinutes: 0 }, { staleQueuedMinutes: -1 }, { staleQueuedMinutes: 1.5 }]) {
    expect(() => ownerConfig.parseConfig({ ...source,  ...{ ...source, ci } , id: "example"})).toThrow();
  }
  expect(ownerConfig.parseConfig({ ...source,  ...{ ...source, ci: { runners: 2, precedence: 'cancel-when-saturated', staleQueuedMinutes: 60, localCheck: 'quick' } } , id: "example"}).ci.runners).toBe(2);
});

it('validates the optional urgent message priority privilege', () => {
  const config = configuration();
  for (const urgentMessages of [true, false]) {
    config.priorities = [{ name: 'expedite', urgentMessages }];
    expect(ownerConfig.parseConfig(config).priorities).toEqual([{ name: 'expedite', urgentMessages }]);
  }
  for (const urgentMessages of ['true', 1, null]) {
    expect(() => ownerConfig.parseConfig({ ...config,  ...{ ...config, priorities: [{ name: 'expedite', urgentMessages }] } , id: "example"})).toThrow();
  }
});

it('loads optional stalled advice through tasks.stall and rejects ambiguous rules with the configuration path', () => {
  const config = configuration();
  expect(ownerConfig.parseConfig(config).tasks.stall.advice).toBeUndefined();
  const rule = { level: 1, metric: 'ageHours', at: 1, action: 'Identify the remaining outcome.' };
  const withAdvice = (advice: unknown) => ({ ...config, tasks: { ...config.tasks, stall: { ...config.tasks.stall, advice } } });
  expect(ownerConfig.parseConfig(withAdvice({ rules: [rule] })).tasks.stall.advice).toEqual({ enabled: true, rules: [rule] });
  expect(ownerConfig.parseConfig(withAdvice({ enabled: false })).tasks.stall.advice).toEqual({ enabled: false, rules: [] });
  expect(() => ownerConfig.parseConfig(withAdvice({ rules: [rule, rule] }))).toThrow('tasks.stall.advice.rules: Duplicate metric/threshold');
  expect(() => ownerConfig.parseConfig(withAdvice({ rules: [{ ...rule, metric: 'ownReturns', at: 1.5 }] }))).toThrow('Return thresholds must be positive safe integers');
  expect(() => ownerConfig.parseConfig(withAdvice({ rules: [{ ...rule, action: 'One\nTwo' }] }))).toThrow('one short action sentence');
  expect(() => ownerConfig.parseConfig({ ...config, tasks: { ...config.tasks, stalled: config.tasks.stall } })).toThrow();
});
