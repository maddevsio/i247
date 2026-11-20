import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import { expect, it } from 'vitest';
import { checkBrief, checkMarkdown, parseCheckResult } from '../../src/quality/check-result.js';
import { checkFixture, checkStage } from '../fixtures/check-fixture.js';

it('renders one coherent result for agents and humans including stats and fenced diagnostics', () => {
  const report = checkFixture();
  report.stages[4].metrics = { tests: 20, statements: 100, branches: 100, functions: 100, lines: 100 };
  const brief = checkBrief(report);
  expect(brief).toMatchObject({ status: 'success', identity: 'PR #39 · aaaaaaa', failed_stage: null });
  const markdown = checkMarkdown(brief);
  expect(markdown).toContain('✅ success');
  expect(markdown).toContain('tests: 20; statements: 100; branches: 100; functions: 100; lines: 100');
  expect(markdown).toContain(report.sha);
  expect(markdown).toContain('[Evidence](https://github.com/run/42)');
  expect(markdown).not.toContain('Failed stage:');
  expect(markdown).not.toContain('Diagnostic unavailable');
  expect(markdown).toContain('| identity | ✅ passed | 100 ms | — |');
  report.pr = '';
  report.stages[1] = { ...checkStage('install', 'failed'), duration_ms: null, diagnostic: '<bad> & | `code`\ntry again' };
  report.stages[2].status = 'skipped'; report.stages[3].status = 'unknown';
  expect(checkBrief(report)).toMatchObject({ status: 'failure', identity: 'feature · aaaaaaa', failed_stage: 'install', next: asymmetric.stringContaining('Fix install') });
  expect(checkMarkdown(checkBrief(report))).toContain('Failed stage: install.\n\n```\n<bad> & | `code`\ntry again\n```\n');
  report.stages = [checkStage('install')];
  expect(checkBrief(report).status).toBe('unknown');
  report.expected_stages = [];
  report.stages = [];
  expect(checkBrief(report).status).toBe('unknown');
  report.expected_stages = ['build'];
  report.stages = [checkStage('build', 'unknown')];
  expect(checkMarkdown(checkBrief(report))).toContain('no passing result is established');
  const pending = { ...brief, status: 'pending' as const };
  expect(checkMarkdown(pending)).toContain('⏳ pending');
});

it('rejects missing, stale and malformed untrusted reports rather than presenting passing data', () => {
  const base = checkFixture();
  expect(parseCheckResult(base, base)).toEqual(base);
  const invalid = [{ ...base, expected_stages: null }, { ...base, expected_stages: [] }, { ...base, expected_stages: [2] }, undefined, null, [], 1, { ...base, version: 2 }, { ...base, sha: 'old' }, { ...base, run: '43' },
    { ...base, attempt: '2' }, { ...base, ref: 1 }, { ...base, pr: null }, { ...base, links: null }, { ...base, links: [1] },
    { ...base, links: ['https://evil.test'] }, { ...base, stages: null }, { ...base, stages: [] }];
  for (const value of invalid) expect(parseCheckResult(value, base)).toBeNull();
  for (const change of [null, { name: 2 }, { status: 'green' }, { duration_ms: -1 }, { duration_ms: 'fast' },
    { duration_ms: Infinity }, { diagnostic: false }, { metrics: null }, { metrics: [] }, { metrics: 'bad' }, { metrics: { bad: null } }, { metrics: { bad: Infinity } }]) {
    const stage = change === null ? null : { ...checkStage('tests'), ...change };
    expect(parseCheckResult({ ...base, stages: [stage] }, base)).toBeNull();
  }
  expect(parseCheckResult({ ...base, stages: [checkStage('same'), checkStage('same')] }, base)).toBeNull();
  expect(parseCheckResult({ ...base, stages: [{ ...checkStage('tests'), diagnostic: 'bad', duration_ms: null, metrics: { tests: 2, report: 'partial' } }] }, base)).not.toBeNull();
});

it.each([
  ['plain failure', '```'],
  ['- Expected\n+ Received\n  50| <value> & `code` > 0\n     | ^', '```'],
  ['before\n```\n````` trailing\n```\nafter', '``````'],
  ['', '```'],
  ['ends in a newline\n', '```'],
])('preserves the diagnostic %j inside a fence longer than every backtick run', (diagnostic, fence) => {
  const report = checkFixture();
  report.stages[4] = { ...checkStage('tests', 'failed'), diagnostic };
  const markdown = checkMarkdown(checkBrief(report));
  const expected = `Failed stage: tests.\n\n${fence}\n${diagnostic}\n${fence}\n\n`;
  expect(markdown).toContain(expected);
  expect(markdown.slice(markdown.indexOf(expected) + expected.length)).toMatch(/^\| Stage \|/);
});

it('accepts explicitly planned skips without calling them passed; unexplained or unplanned skips stay unknown', () => {
  const report = checkFixture();
  report.stages[4] = { ...checkStage('tests', 'skipped'), duration_ms: null, diagnostic: 'skipped: documentation' };
  expect(checkBrief(report).status).toBe('unknown');
  report.stages.push(checkStage('plan', 'failed'));
  expect(checkBrief(report).status).toBe('failure');
  report.stages.at(-1)!.status = 'unknown';
  expect(checkBrief(report).status).toBe('unknown');
  report.stages.at(-1)!.status = 'passed';
  report.expected_stages.push('plan');
  expect(checkBrief(report).status).toBe('success');
  expect(checkMarkdown(checkBrief(report))).toContain('⏭ skipped: documentation');
  report.stages[4].diagnostic = 'unexplained';
  expect(checkBrief(report).status).toBe('unknown');
  report.stages[4].diagnostic = null;
  expect(checkBrief(report).status).toBe('unknown');
});

it.each([[356980, '5m 57s (356980 ms)'], [14922, '14.9 s (14922 ms)'], [567, '567 ms']])('renders duration %i with its exact value', (ms, text) => {
  const report = checkFixture();
  report.stages[0].duration_ms = Number(ms);
  expect(checkMarkdown(checkBrief(report))).toContain(String(text));
});

it('prints planned skip reason exactly once', () => {
  const report = checkFixture();
  report.stages[0] = { ...checkStage('tests', 'skipped'), diagnostic: 'skipped: documentation', metrics: { reason: 'documentation', previous: 'unavailable' } };
  const row = checkMarkdown(checkBrief(report)).split('\n').find(line => line.startsWith('| tests |'))!;
  expect(row).toContain('⏭ skipped: documentation');
  expect(row).toContain('previous: unavailable');
  expect(row.match(/documentation/g)).toHaveLength(1);
  expect(row).not.toContain('skipped: skipped:');
});
