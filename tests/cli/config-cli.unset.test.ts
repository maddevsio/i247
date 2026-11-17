import { afterEach, expect, it, vi } from 'vitest';
vi.mock('../../src/github/github-process.js', () => ({ githubExec: vi.fn() }));
vi.mock('../../src/task/writer-release.js', () => ({ requireReleasedWriter: vi.fn() }));
vi.mock('node:fs', { spy: true });
import * as fs from 'node:fs';
import * as paths from 'node:path';
import * as yaml from 'yaml';
import * as cli from '../../src/cli/cli.js';
import { githubExec } from '../../src/github/github-process.js';
import { desiredScenario, operationalScenario } from '../fixtures/operational-config-fixture.js';

afterEach(() => { vi.restoreAllMocks(); });

function setup() {
  vi.mocked(githubExec).mockClear();
  vi.mocked(fs.renameSync).mockClear();
  const { config, file, store: overlay } = desiredScenario();
  let output = '';
  const invoke = (command: string, extra: string[] = []) => {
    cli.runCli(['config', command, '--config', file, '--project', 'example', '--format', 'json', ...extra], text => { output = text; });
    return JSON.parse(output) as { values: { key: string; value: unknown; source: string }[] };
  };
  const flags = ['--role', 'coordinator', '--session', 'unset-session', '--key', 'ci.runners'];
  return { config, file, overlay, invoke, flags };
}

it('removes one desired field, restores its default and repeats without another write', async () => {
  const { loadConfig } = await import('../../src/config/config-file.js');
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
  expect(yaml.parse(fs.readFileSync(s.file, 'utf8')).ci).not.toHaveProperty('runners');
});

it('unsets desired values through JSON without creating a legacy overlay', () => {
  const s = setup();
  const request = paths.join(s.file, '..', 'request.json');
  fs.writeFileSync(request, JSON.stringify({ command: 'unset', project: 'example', key: 'ci.runners' }));
  let result = '';
  cli.runCli(['config', '--config', s.file, '--role', 'coordinator', '--session', 'actual', '--input', request, '--format', 'json'], text => { result = text; });
  expect(JSON.parse(result).values).toContainEqual({ key: 'ci.runners', value: 1, source: 'desired-config' });
  expect(fs.existsSync(s.overlay)).toBe(false);
});

it('refuses missing identity/key, values, structural keys and unauthorized or unreleased writers', async () => {
  const { requireReleasedWriter } = await import('../../src/task/writer-release.js');
  const store = await import('../../src/config/operational-store.js');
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
  delete s.config.operational;
  expect(() => store.removeOperational(s.config, s.file, 'ci.runners', {})).toThrow('No operational store');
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
  const config = yaml.parse(fs.readFileSync(s.file, 'utf8'));
  config.delivery = delivery;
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

it('reports adoption in text and refuses desired edits until legacy values are migrated', () => {
  const s = setup();
  let output = '';
  cli.runCli(['config', 'status', '--config', s.file], text => { output = text; });
  expect(JSON.parse(output).consumers).toEqual(expect.any(Array));
  const legacy = operationalScenario();
  const before = fs.readFileSync(legacy.file, 'utf8');
  expect(() => cli.runCli(['config', 'unset', '--config', legacy.file, ...s.flags], () => {})).toThrow('Legacy immediate operational overlay');
  expect(fs.readFileSync(legacy.file, 'utf8')).toBe(before);
});
