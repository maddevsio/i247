import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { stringify } from 'yaml';
import { loadConfig } from '../src/config-file.js';
import { parseConfig } from '../src/config.js';
import type { FactoryConfig } from '../src/config.js';

function configuration(): FactoryConfig {
  return loadConfig('examples/factory.yaml');
}

describe('configuration', () => {
  it('loads the documented topology and supports a terminal initial stage', () => {
    const config = configuration();
    expect(config.topology.observers).toEqual(['observer']);
    config.processes.feature.initial = 'done';
    config.processes.feature.stages = { done: { role: null, transitions: {} } };
    expect(parseConfig(config).processes.feature.initial).toBe('done');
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

  it.each(['projects', 'profiles', 'roles', 'processes'] as const)('requires a nonempty %s registry', (key) => {
    const config = configuration();
    config[key] = {};
    expect(() => parseConfig(config)).toThrow('At least one');
  });

  it.each([
    ['profile', (config: FactoryConfig) => { config.roles.implementer.profile = 'absent'; }],
    ['coordinator role', (config: FactoryConfig) => { config.topology.coordinator = 'absent'; }],
    ['observer role', (config: FactoryConfig) => { config.topology.observers = ['absent']; }],
    ['initial stage', (config: FactoryConfig) => { config.processes.feature.initial = 'absent'; }],
    ['stage role', (config: FactoryConfig) => { config.processes.feature.stages.implementation.role = 'absent'; }],
    ['transition stage', (config: FactoryConfig) => { config.processes.feature.stages.implementation.transitions.submit.to = 'absent'; }],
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
    ['Capabilities', (config: FactoryConfig) => { config.roles.observer.tools.push('production.overview'); }],
    ['Evidence requirements', (config: FactoryConfig) => { config.processes.feature.stages.review.transitions.approve.requires.push('review'); }],
    ['Observers', (config: FactoryConfig) => { config.topology.observers.push('observer'); }],
  ] as const)('rejects duplicate %s', (message, mutate) => {
    const config = configuration();
    mutate(config);
    expect(() => parseConfig(config)).toThrow(message);
  });

  it.each(['assignment.claim', 'context.get', 'work.submit', 'check.record', 'check.run', 'review.record', 'acceptance.record'] as const)('rejects specialist capability %s for a renamed coordinator', (capability) => {
    const config = configuration();
    config.roles.dispatcher = config.roles.coordinator;
    delete config.roles.coordinator;
    config.topology.coordinator = 'dispatcher';
    config.roles.dispatcher.tools.push(capability);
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

  it.each(['task.create', 'context.get'] as const)('rejects unsupported observer capability %s', (capability) => {
    const config = configuration();
    config.roles.observer.tools.push(capability);
    expect(() => parseConfig(config)).toThrow('Observer supports overview and capacity only');
  });

  it.each([
    ['Terminal stage has transitions', (config: FactoryConfig) => {
      config.processes.feature.stages.done.transitions = { restart: { to: 'implementation', requires: [] } };
    }],
    ['Active stage has no transitions', (config: FactoryConfig) => {
      config.processes.feature.stages.implementation.transitions = {};
    }],
    ['Unreachable stage', (config: FactoryConfig) => {
      config.processes.feature.stages.orphan = { role: null, transitions: {} };
    }],
    ['Stage cannot reach completion', (config: FactoryConfig) => {
      config.processes.feature.stages.acceptance.transitions.finish.to = 'implementation';
      delete config.processes.feature.stages.done;
    }],
  ] as const)('rejects invalid process graph: %s', (message, mutate) => {
    const config = configuration();
    mutate(config);
    expect(() => parseConfig(config)).toThrow(message);
  });
});
