import { z } from 'zod';
import { afterEach, expect, it, vi } from 'vitest';
vi.mock('../../src/github/process.js', () => ({ githubExec: vi.fn() }));
vi.mock('../../src/task/writer-release.js', () => ({ requireReleasedWriter: vi.fn() }));
vi.mock('node:fs', { spy: true });
import * as fs from 'node:fs';
import * as paths from 'node:path';
import * as yaml from 'yaml';
import * as cli from '../../src/cli/cli.js';
import { githubExec } from '../../src/github/process.js';
import { desiredScenario, operationalScenario, readOperationalValues } from '../fixtures/operational-config-fixture.js';
import { runSynchronousCli } from '../fixtures/input/synchronous-cli.js';

afterEach(() => { vi.restoreAllMocks(); });

function setup() {
  vi.mocked(githubExec).mockClear();
  vi.mocked(fs.renameSync).mockClear();
  const { config, file, store: overlay } = desiredScenario();
  let output = '';
  const invoke = (command: string, extra: string[] = []) => {
    runSynchronousCli(['config', command, '--config', file, '--format', 'json', ...extra], text => { output = text; });
    return JSON.parse(output) as { values: { key: string; value: unknown; source: string }[] };
  };
  const flags = ['--role', 'coordinator', '--session', 'unset-session', '--key', 'ci.runners'];
  return { config, file, overlay, invoke, flags };
}

it('removes one desired field, restores its default and repeats without another write', async () => {
  const { loadConfig } = await import('../../src/config/file.js');
  const s = setup();
  s.config.ci.runners = 7; s.config.ci.precedence = 'never';
  fs.writeFileSync(s.file, yaml.stringify(s.config));
  for (let attempt = 0; attempt < 2; attempt++) {
    const result = s.invoke('unset', s.flags);
    expect(result.values).toContainEqual({ key: 'ci.runners', value: 1, source: 'desired-config' });
    expect(result.values).toContainEqual({ key: 'ci.precedence', value: 'never', source: 'desired-config' });
    expect(loadConfig(s.file).ci.runners).toBe(1);
    expect(s.invoke('show')).toEqual(result);
  }
  expect(vi.mocked(fs.renameSync)).toHaveBeenCalledTimes(1);
  expect(vi.mocked(githubExec)).not.toHaveBeenCalled();
  expect(yaml.parse(fs.readFileSync(s.file, 'utf8'))).not.toHaveProperty('ci.runners');
});

it('unsets desired values through JSON without creating a legacy overlay', async () => {
  const s = setup();
  const request = paths.join(s.file, '..', 'request.json');
  fs.writeFileSync(request, JSON.stringify({ command: 'unset', key: 'ci.runners' }));
  let result = '';
  await cli.runCli(['config', '--config', s.file, '--role', 'coordinator', '--session', 'actual', '--input', request, '--format', 'json'], text => { result = text; });
  expect(readOperationalValues(result)).toContainEqual({ key: 'ci.runners', value: 1, source: 'desired-config' });
  expect(fs.existsSync(s.overlay)).toBe(false);
});

it('refuses missing identity/key, values, structural keys and unauthorized or unreleased writers', async () => {
  const { requireReleasedWriter } = await import('../../src/task/writer-release.js');
  const s = setup();
  for (const flag of ['--role', '--session', '--key']) {
    expect(() => s.invoke('unset', s.flags.filter((_, i) => i !== s.flags.indexOf(flag) && i !== s.flags.indexOf(flag) + 1))).toThrow('requires --key');
  }
  expect(() => s.invoke('unset', [...s.flags, '--value', '2'])).toThrow('does not accept --value');
  expect(() => s.invoke('unset', s.flags.map(value => value === 'ci.runners' ? 'root' : value))).toThrow('explicit stopped installation migration');
  expect(() => s.invoke('unset', s.flags.map(value => value === 'coordinator' ? 'implementer' : value))).toThrow('Forbidden');
  vi.mocked(requireReleasedWriter).mockImplementationOnce(() => { throw new Error('unreleased'); });
  expect(() => s.invoke('unset', s.flags)).toThrow('unreleased');
  expect(fs.existsSync(s.overlay)).toBe(false);
});

it('preserves desired configuration on rename failure and cleans temporary files', () => {
  const s = setup();
  const before = fs.readFileSync(s.file, 'utf8');
  vi.mocked(fs.renameSync).mockImplementationOnce(() => { throw new Error('rename refused'); });
  expect(() => s.invoke('unset', s.flags)).toThrow('rename refused');
  expect(fs.readFileSync(s.file, 'utf8')).toBe(before);
  expect(fs.readdirSync(paths.join(s.file, '..'))).toEqual(['config.yaml']);
});

function showDelivery(delivery: Record<string, unknown>, format?: string) {
  const s = setup();
  const config = configMapping.parse(yaml.parse(fs.readFileSync(s.file, 'utf8')));
  config.delivery = delivery;
  fs.writeFileSync(s.file, yaml.stringify(config));
  let output = '';
  runSynchronousCli(['config', 'show', '--config', s.file, ...(format ? ['--format', format] : [])], text => { output = text; });
  return output;
}

it('shows the resolved serial strategy beside its retained batch cap', () => {
  expect(JSON.parse(showDelivery({ strategy: 'serial', freshness: 'merge-result', batch: { max: 3 } }, 'json')) as unknown).toHaveProperty(['delivery'], { strategy: 'serial', targetBranch: ':default', batchMax: 1, configuredBatchMax: 3 });
  expect(showDelivery({ strategy: 'serial', freshness: 'merge-result', batch: { max: 3 } }))
    .toContain('delivery: serial · target :default · 1 per candidate CI (configured batch.max 3)');
});

it('shows the resolved batch strategy and effective cap', () => {
  expect(JSON.parse(showDelivery({ strategy: 'batch', freshness: 'merge-result', targetBranch: 'dev', batch: { max: 3 } }, 'json')) as unknown).toHaveProperty(['delivery'], { strategy: 'batch', targetBranch: 'dev', batchMax: 3, configuredBatchMax: 3 });
  const text = showDelivery({ strategy: 'batch', freshness: 'merge-result', targetBranch: 'dev', batch: { max: 3 } });
  expect(text).toContain('delivery: batch · target dev · 3 per candidate CI');
  expect(text).not.toContain('configured batch.max');
});

it('reports adoption in text and refuses desired edits until legacy values are migrated', async () => {
  const s = setup();
  let output = '';
  await cli.runCli(['config', 'status', '--config', s.file], text => { output = text; });
  expect(output).toContain('cli: unknown · next-invocation');
  const legacy = operationalScenario();
  const before = fs.readFileSync(legacy.file, 'utf8');
  expect(() => cli.runCli(['config', 'unset', '--config', legacy.file, ...s.flags], () => {})).toThrow('Legacy immediate operational overlay');
  expect(fs.readFileSync(legacy.file, 'utf8')).toBe(before);
});

it.each([[undefined, 'trunk'], [':default', 'trunk'], ['dev', 'dev']])('resolves the PR base for config target %s', (targetBranch, ref) => {
  const s = setup();
  s.config.delivery.targetBranch = targetBranch;
  fs.writeFileSync(s.file, yaml.stringify(s.config));
  const sha = 'b'.repeat(40);
  vi.mocked(githubExec).mockImplementation((_command, args) => {
    if (args[1].endsWith(`/branches/${ref}`)) return JSON.stringify({ commit: { sha } });
    return JSON.stringify({ default_branch: 'trunk' });
  });
  expect(s.invoke('delivery-target')).toEqual({ ref, sha });
});

it('requires GitHub readiness to resolve a PR base', () => {
  const s = setup();
  delete s.config.githubReadiness;
  fs.writeFileSync(s.file, yaml.stringify(s.config));
  expect(() => s.invoke('delivery-target')).toThrow('requires project GitHub readiness');
});

const configMapping = z.record(z.string(), z.unknown());
