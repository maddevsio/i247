import { expect, it, vi, beforeEach } from 'vitest';
import * as rendering from '../src/output/text.js';
import * as capacityOutput from '../src/output/capacity.js';
import * as helpOutput from '../src/output/command-help.js';
import { commandHelp } from '../src/command-catalog.js';
import * as childProcess from 'node:child_process';
import * as cli from '../src/cli.js';

import { configuration } from './fixture.js';
import { githubFixture } from './github-fixture.js';
vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
beforeEach(() => { vi.mocked(childProcess.execFileSync).mockReset(); githubFixture(); });

it('omits absent facts, keeps zero and false, escapes multiline text and ends with the next action', () => {
  expect(rendering.text('result', { missing: null, absent: undefined, empty: '', zero: 0, flag: false,
    nested: { reason: 'first\nsecond\rline ⏳ ⛔' }, list: ['one', { verdict: 'failed' }, null, {}], emptyList: [] }, 'read\nagain'))
    .toBe('result\nzero: 0\nflag: false\nnested.reason: first second line ❔ ❔\nlist: one\nlist: verdict: failed\nnext: read again\n');
  for (const status of [{ status: 'published', next: 'review' }, { ready: true }, { ready: false }, { passed: true }, { passed: false }, {}]) {
    const output = rendering.operation('command', status);
    expect(output).not.toContain('null');
    expect(output.trim().split('\n').at(-1)).toMatch(/^next:/);
  }
});

it('renders missing, stale, exhausted and credit observations without inventing availability', () => {
  const output = capacityOutput.renderCapacity({ source: 'builtin', status: 'unknown', reason: 'stale', observed_at: null, freshness: 'stale', cached: false,
    products: [{ product: 'codex', quota: { status: 'unknown', reason: 'provider_rate_limited', source: null,
      observed_at: null, freshness: 'last_known', age_seconds: 720, ordinary_usage_allowed: false,
      pools: [{ windows: [{ window_minutes: 10080, used_percent: 100, remaining_percent: 0, resets_at: '2026-11-12T06:44:00Z', state: 'exhausted' }], credits: { has_credits: true, unlimited: false } }] } }] });
  for (const fact of ['unknown', 'last_known', 'remaining_percent: 0', 'exhausted', 'has_credits: true', 'provider_rate_limited']) expect(output).toContain(fact);
  expect(output).not.toContain('null');
});

it('keeps schemas in JSON and summarizes operation parameters in text', () => {
  for (const command of ['task-update', 'task-decision']) {
    const result = commandHelp(configuration(), command === 'task-update' ? 'implementer' : 'reviewer', command, 'sample', 'examples/factory.yaml');
    expect(helpOutput.renderHelp(result)).toContain('parameters: projectId, issue');
    expect(helpOutput.renderHelp(result)).not.toContain('$schema');
  }
  expect(helpOutput.renderHelp({ command: 'single', schema: { properties: { action: {} } }, next: 'read' })).toContain('parameters: action');
});

it('defaults all read-only public projections to text and supports both legacy text aliases', async () => {
  const base = ['--config', 'examples/factory.yaml', '--project', 'sample'];
  for (const command of [
    [...base, '--issue', '8', 'task-status'], [...base, '--issue', '8', '--pr', '17', 'pr-status'],
    [...base, '--sha', 'a'.repeat(40), 'ci-status'],
    [...base, '--role', 'implementer', 'briefing'],
    [...base, '--role', 'implementer', 'command-help', 'task-update'],
  ]) {
    const outputs: string[] = [];
    for (const format of [[], ['--format', 'text'], ['--format', 'brief'], ['--format', 'markdown']]) await cli.runCli([...command, ...format], value => outputs.push(value));
    expect(new Set(outputs).size).toBe(1);
    expect(outputs[0].trim().split('\n').at(-1)).toMatch(/^next:/);
    expect(outputs[0]).not.toContain('null');
  }
  expect(() => cli.runCli(['context-get'], () => {})).toThrow('Unknown command');
});
