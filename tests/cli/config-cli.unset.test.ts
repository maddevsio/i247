import { afterEach, expect, it, vi } from 'vitest';
vi.mock('../../src/github/github-process.js', () => ({ githubExec: vi.fn() }));
vi.mock('../../src/task/writer-release.js', () => ({ requireReleasedWriter: vi.fn() }));
vi.mock('node:fs', async importOriginal => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return { ...actual, renameSync: vi.fn(actual.renameSync) };
});
import * as fs from 'node:fs';
import * as paths from 'node:path';
import * as yaml from 'yaml';
import * as cli from '../../src/cli/cli.js';
import { githubExec } from '../../src/github/github-process.js';
import { operationalScenario } from '../fixtures/operational-config-fixture.js';

afterEach(() => { vi.restoreAllMocks(); });

function setup(driver: 'file' | 'github-variables') {
  vi.mocked(githubExec).mockClear();
  vi.mocked(fs.renameSync).mockClear();
  const { config, file, store: overlay } = operationalScenario(driver);
  let output = '';
  const invoke = (command: string, extra: string[] = []) => {
    cli.runCli(['config', command, '--config', file, '--project', 'example', '--format', 'json', ...extra], text => { output = text; });
    return JSON.parse(output) as { values: { key: string; value: unknown; source: string }[] };
  };
  const flags = ['--role', 'coordinator', '--session', 'unset-session', '--key', 'ci.runners'];
  return { config, file, overlay, invoke, flags };
}

it.each(['file', 'github-variables'] as const)('removes only one %s override, restores tracked sources and repeats without writes', async driver => {
  const files = await import('../../src/config/config-file.js');
  const s = setup(driver);
  const values: Record<string, unknown> = { 'ci.runners': 7, 'ci.precedence': 'never' };
  const transport = vi.mocked(githubExec).mockImplementation((_command, args) => {
    if (args.includes('DELETE')) { delete values['ci.runners']; return ''; }
    return Object.entries(values).map(([key, value]) => JSON.stringify({ name: `I247_${key.replace('.', '_').toUpperCase()}`, value: JSON.stringify(value) })).join('\n');
  });
  if (driver === 'file') fs.writeFileSync(s.overlay, yaml.stringify(values));
  const renames = vi.mocked(fs.renameSync);
  const tracked = fs.readFileSync(s.file, 'utf8');
  for (let attempt = 0; attempt < 2; attempt++) {
    const result = s.invoke('unset', s.flags);
    expect(result.values).toContainEqual({ key: 'ci.runners', value: 1, source: 'tracked' });
    expect(result.values).toContainEqual({ key: 'ci.precedence', value: 'never', source: driver });
    expect(files.loadConfig(s.file).projects.example.ci.runners).toBe(1);
    expect(s.invoke('show')).toEqual(result);
  }
  if (driver === 'file') {
    expect(yaml.parse(fs.readFileSync(s.overlay, 'utf8'))).toEqual({ 'ci.precedence': 'never' });
    expect(renames).toHaveBeenCalledTimes(1);
  }
  else expect(transport.mock.calls.filter(call => call[1].includes('DELETE')).map(call => call[1])).toEqual([
    ['api', `repos/${s.config.projects.example.githubReadiness!.repository}/actions/variables/I247_CI_RUNNERS`, '--method', 'DELETE'],
  ]);
  expect(fs.readFileSync(s.file, 'utf8')).toBe(tracked);
});

it('unsets through JSON input and leaves absent file stores untouched', () => {
  const s = setup('file');
  expect(s.invoke('unset', s.flags).values).toContainEqual({ key: 'ci.runners', value: 1, source: 'tracked' });
  expect(fs.existsSync(s.overlay)).toBe(false);
  fs.writeFileSync(s.overlay, 'ci.runners: 5\n');
  const request = paths.join(s.file, '..', 'request.json');
  fs.writeFileSync(request, JSON.stringify({ command: 'unset', project: 'example', key: 'ci.runners' }));
  let result = '';
  cli.runCli(['config', '--config', s.file, '--role', 'coordinator', '--session', 'actual', '--input', request, '--format', 'json'], text => { result = text; });
  expect(JSON.parse(result).values).toContainEqual({ key: 'ci.runners', value: 1, source: 'tracked' });
  expect(yaml.parse(fs.readFileSync(s.overlay, 'utf8'))).toEqual({});
});

it('refuses missing identity/key, values, structural keys and unauthorized or unreleased writers', async () => {
  const { requireReleasedWriter } = await import('../../src/task/writer-release.js');
  const store = await import('../../src/config/operational-store.js');
  const s = setup('file');
  for (const flag of ['--role', '--session', '--key']) {
    expect(() => s.invoke('unset', s.flags.filter((_, i) => i !== s.flags.indexOf(flag) && i !== s.flags.indexOf(flag) + 1))).toThrow('requires --key');
  }
  expect(() => s.invoke('unset', [...s.flags, '--value', '2'])).toThrow('does not accept --value');
  expect(() => s.invoke('unset', s.flags.map(value => value === 'ci.runners' ? 'root' : value))).toThrow('Not an operational key');
  expect(() => s.invoke('unset', s.flags.map(value => value === 'coordinator' ? 'implementer' : value))).toThrow('Forbidden');
  vi.mocked(requireReleasedWriter).mockImplementationOnce(() => { throw new Error('unreleased'); });
  expect(() => s.invoke('unset', s.flags)).toThrow('unreleased');
  expect(fs.existsSync(s.overlay)).toBe(false);
  delete s.config.projects.example.operational;
  expect(() => store.removeOperational(s.config, 'example', s.file, 'ci.runners', {})).toThrow('No operational store');
});

it('preserves file contents on rename failure and cleans temporary files', () => {
  const s = setup('file');
  fs.writeFileSync(s.overlay, 'ci.runners: 7\n');
  vi.mocked(fs.renameSync).mockImplementationOnce(() => { throw new Error('rename refused'); });
  expect(() => s.invoke('unset', s.flags)).toThrow('rename refused');
  expect(fs.readFileSync(s.overlay, 'utf8')).toBe('ci.runners: 7\n');
  expect(fs.readdirSync(paths.join(s.file, '..')).sort()).toEqual(['config.yaml', 'overlay.yaml']);
});

it('propagates uncertain GitHub deletion without retry or success output', () => {
  const s = setup('github-variables');
  vi.mocked(githubExec).mockImplementation((_command, args) => {
    if (args.includes('DELETE')) throw new Error('failed write');
    return '{"name":"I247_CI_RUNNERS","value":"7"}';
  });
  expect(() => s.invoke('unset', s.flags)).toThrow('observe config show and explicitly retry');
  expect(vi.mocked(githubExec).mock.calls.filter(call => call[1].includes('DELETE'))).toHaveLength(1);
});

function showDelivery(delivery: Record<string, unknown>, format?: string) {
  const s = setup('file');
  const config = yaml.parse(fs.readFileSync(s.file, 'utf8'));
  config.projects.example.delivery = delivery;
  fs.writeFileSync(s.file, yaml.stringify(config));
  let output = '';
  cli.runCli(['config', 'show', '--config', s.file, '--project', 'example', ...(format ? ['--format', format] : [])], text => { output = text; });
  return output;
}

it('shows the resolved serial strategy beside its retained batch cap', () => {
  expect(JSON.parse(showDelivery({ strategy: 'serial', freshness: 'merge-result', batch: { max: 3 } }, 'json')).delivery)
    .toEqual({ strategy: 'serial', batchMax: 1, configuredBatchMax: 3 });
  expect(showDelivery({ strategy: 'serial', freshness: 'merge-result', batch: { max: 3 } }))
    .toContain('delivery: serial · 1 per candidate CI (configured batch.max 3)');
});

it('shows the resolved batch strategy and effective cap', () => {
  expect(JSON.parse(showDelivery({ strategy: 'batch', freshness: 'merge-result', batch: { max: 3 } }, 'json')).delivery)
    .toEqual({ strategy: 'batch', batchMax: 3, configuredBatchMax: 3 });
  const text = showDelivery({ strategy: 'batch', freshness: 'merge-result', batch: { max: 3 } });
  expect(text).toContain('delivery: batch · 3 per candidate CI');
  expect(text).not.toContain('configured batch.max');
});
