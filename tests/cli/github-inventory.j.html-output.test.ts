import { fixtureConfigFile } from '../fixtures/fixture.js';
import { assertBudget } from '../fixtures/github-budget.js';
import inventory from '../../src/github/github-inventory.json' with { type: 'json' };
import { capacityResultSchema } from '../../src/capacity/capacity-schema.js';
import { cliInput } from '../../src/cli/cli-input.js';
import { htmlBars, htmlDocument, escapeHtml, htmlSha, htmlTime } from '../../src/output/html.js';
import { htmlOutput } from '../../src/bootstrap/render-html-output.js';
import { runCli } from '../../src/cli/cli.js';
import { showOwnerReport } from '../../src/bootstrap/owner-report.js';
import * as fs from 'node:fs';
import * as paths from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { tmpdir } from 'node:os';

const directories: string[] = [];
afterEach(() => { directories.splice(0).forEach(path => fs.rmSync(path, { recursive: true, force: true })); });
function render(command: string, snapshot: unknown, options: Parameters<typeof htmlOutput>[2] = {}) {
  const path = htmlOutput(command, snapshot, options).trim(); directories.push(paths.dirname(path));
  expect(path).toMatch(/^\/.*\.html$/);
  const source = fs.readFileSync(path, 'utf8');
  expect(source).toMatch(/^<!doctype html>/);
  expect(source).toContain('<h1>'); expect(source).toContain('Snapshot <time');
  expect(source).not.toMatch(/Snapshot facts|<pre>/);
  const visible = source.replace(/<script>[\s\S]*?<\/script>|<style>[\s\S]*?<\/style>|<[^>]+>/g, '');
  expect(visible).not.toMatch(/[a-f0-9]{40}|\d{2}:\d{2}:\d{2}\.\d{3}Z/);
  expect(source).not.toMatch(/<[^>]+src=|@import|url\(|\bvh\b|height:\s*100%/);
  for (const value of source.matchAll(/(?:color|fill|background):?="?([^;">]+)/g)) expect(value[1]).toMatch(/^var\(--/);
  return source;
}
const capacity = capacityResultSchema.parse({ source: 'builtin', status: 'unknown', reason: null, observed_at: null, freshness: 'stale', cached: false,
  github: { remaining: 127, limit: 5000, resets_at: '2026-11-13T10:00:00Z' }, githubGraphql: { remaining: 8, limit: 0, resets_at: '2026-11-13T11:00:00Z' },
  products: [{ product: 'codex', quota: { status: 'unknown', reason: null, source: null, observed_at: null, ordinary_usage_allowed: false, freshness: 'last_known', age_seconds: 720,
    pools: [{ windows: [{ window_minutes: 300, used_percent: 61, remaining_percent: 39, resets_at: '2026-11-13T12:00:00Z', state: 'open' }, { window_minutes: null, used_percent: null, remaining_percent: null, resets_at: null, state: 'expired_window' }], credits: { has_credits: true, unlimited: false } }] } }] });

it('renders quota windows, credits, freshness and independent GitHub counts without inferring unknowns', () => {
  const source = render('capacity', capacity);
  for (const fact of ['39% remaining', '127/5000', '8/0', '2026-11-13T12:00:00Z', 'last_known', 'credits:', 'unknown% remaining']) expect(source).toContain(fact);
  expect(render('capacity', { ...capacity, products: [{ ...capacity.products[0], quota: { ...capacity.products[0].quota, freshness: null } }], github: null, githubGraphql: undefined })).toContain('not observed');
});

it('renders fixture inventory numbers and escapes every dynamic string', () => {
  const source = render('github-inventory', inventory);
  for (const row of inventory) expect(source).toContain(`<td>${row.REST}</td><td>${row.GraphQL}</td>`);
  expect(escapeHtml('&<>"\'')).toBe('&amp;&lt;&gt;&quot;&#39;');
  expect(htmlDocument(htmlBars([{ label: '<script>', value: null, detail: 'unknown' }, { label: 'over', value: 200, detail: '200' }, { label: 'under', value: -5, detail: '-5' }]))).not.toContain('<script>');
});

it('groups board facts by stage and priority while preserving PR heads and finding rows', () => {
  const base = { title: '<img src=x>', priority: 'low', owner: 'worker', phase: 'pending', startedAt: null, pr: null, marks: {}, readiness: null,
    dependencies: { complete: true, items: [] }, labels: [], next: { actor: 'owner', action: 'work' } };
  const workflowStages = ['build', 'inspect', 'ship'];
  const tasks = workflowStages.map((stage, index) => ({ ...base, stage, issue: index + 1,
    pr: { number: index + 123, head: 'fedcba' } }));
  const board = { workflowStages, tasks, findings: [{ number: 29, title: 'Finding <x>', rows: [{ state: 'fixing', seen: 7 }] }] };
  const source = render('board', board);
  for (const fact of ['#123', 'fedcba', 'build', 'inspect', 'ship', 'low', 'fixing', '&lt;img src=x&gt;']) expect(source).toContain(fact);
  expect(source).not.toContain('<img');
  expect(render('board', { workflowStages, tasks: [], findings: [] })).toContain('build · 0 tasks');
  expect(render('board', { tasks: [], findings: [] })).toContain('0 tasks');
});

it('renders a plain task table when no workflow is configured', () => {
  const source = render('board', { tasks: [{ issue: 8, title: 'Legacy task', priority: 'low',
    pr: null, next: { action: 'Implement' } }], findings: [] });
  expect(source).toContain('<th>Task</th>');
  expect(source).toContain('<td>#8 Legacy task</td>');
  expect(source).toContain('<td>Implement</td>');
  expect(source).not.toContain('class="bar-row"');
});

it('builds the owner report from supplied receipts only and makes missing observations explicit', () => {
  const source = render('owner-report', { day: '2026-11-13', capacity, board: { repository: 'maddevsio/i247', tasks: [{ issue: 8, pr: { number: 108 }, readiness: { readiness: 'pending' } }, { issue: 9, pr: { number: 109 } }, { issue: 10, pr: null }], findings: [{ number: 99, rows: [{ state: 'fixing' }, { state: 'closed' }] }] }, tasks: [
    { issue: 1, delivery: { pr: 101, sha: 'a'.repeat(40), at: '2026-11-13T12:00:00Z' }, pull: { number: 101 }, ci: { status: 'pending' } },
    { issue: 2, delivery: { pr: 102, sha: 'b'.repeat(40), at: '2026-11-13T10:00:00Z' } },
    { issue: 3, ci: {} }, { issue: 4, delivery: { pr: 104, sha: 'c'.repeat(40), at: '2026-11-12T10:00:00Z' } },
  ] });
  expect(source.indexOf('10:00:00Z')).toBeLessThan(source.indexOf('12:00:00Z'));
  expect(source).toContain('pending'); expect(source).toContain('fixing'); expect(source).not.toContain('2026-11-12');
  expect(render('owner-report', { day: '2026-11-13' })).toContain('Delivery receipts not supplied');
  expect(render('owner-report', { day: '2026-11-13', board: {} })).toContain('Finding rows not supplied');
});

it('prints only one HTML file path and preserves JSON/text callbacks; refuses unsupported HTML before execution', () => {
  const writes: string[] = [];
  const input = cliInput(['github-inventory', '--format', 'html'], text => writes.push(text)); input.output(inventory, () => 'text');
  directories.push(paths.dirname(writes[0].trim())); expect(writes).toHaveLength(1); expect(writes[0]).toMatch(/^\/[^\n]+\.html\n$/);
  expect(() => cliInput(['task-start', '--format', 'html'], () => {})).toThrow('HTML output supports');
  for (const format of ['text', 'json']) cliInput(['github-inventory', '--format', format], text => writes.push(text)).output({ n: 7 }, () => 'original');
  expect(writes.slice(1)).toEqual(['original', '{\n  "n": 7\n}\n']);
});

it('reads an owner-report snapshot through the CLI boundary and validates receipts and dates', () => {
  const directory = fs.mkdtempSync(paths.join(tmpdir(), 'report-test-')); directories.push(directory);
  const path = paths.join(directory, 'snapshot.json'); fs.writeFileSync(path, JSON.stringify({ day: '2026-11-13', tasks: [] }));
  const writes: string[] = [];
  for (const format of ['text', 'json', 'html']) assertBudget('saved owner report without observations', () => runCli(['owner-report', '--input-file', path, '--format', format], text => writes.push(text)));
  expect(writes[0]).toBe(writes[1]); directories.push(paths.dirname(writes[2].trim()));
  expect(() => showOwnerReport(cliInput(['owner-report'], () => {}))).toThrow('requires --input-file');
  fs.writeFileSync(path, '{"day":"yesterday"}'); expect(() => showOwnerReport(cliInput(['owner-report', '--input-file', path], () => {}))).toThrow();
});

it('formats safe short commit links and relative times with absolute hover text', () => {
  const now = Date.parse('2026-11-14T12:00:00Z');
  expect(String(htmlSha('a'.repeat(40), 'maddevsio/i247'))).toContain('>aaaaaaa</a>');
  for (const [sha, repo] of [[undefined, undefined], ['abc', undefined], ['abc', 'bad'], ['<x>', 'a/b']]) {
    expect(String(htmlSha(sha, repo))).not.toContain('<a');
  }
  for (const [at, label] of [['2026-11-15T13:00:00.000Z', 'in 1d 1h'], ['2026-11-14T10:30:00Z', '1h 30m ago'], ['2026-11-14T11:59:00Z', '1m ago']]) {
    expect(String(htmlTime(at, now))).toContain(label);
    expect(String(htmlTime(at, now))).toContain(`title="${at}"`);
  }
  for (const at of [null, 'invalid']) expect(String(htmlTime(at, now))).toBe('time unknown');
});

it('keeps project-specific quota colours in multi-project reports and accepts an explicit project', async () => {
  const file = fixtureConfigFile();
  const config = JSON.parse(fs.readFileSync(file.path, 'utf8'));
  const rule = (belowPercent: number) => ({ providers: { codex: { windows: [{ windowMinutes: 300, thresholds: [{ id: 'low', belowPercent, recoverPercent: 50 }] }] } } });
  config.projects.example.capacity.throttle = rule(20);
  config.projects.beta = structuredClone(config.projects.example);
  config.projects.beta.capacity.throttle = rule(5);
  config.projects.gamma = structuredClone(config.projects.example);
  delete config.projects.gamma.capacity.throttle;
  fs.writeFileSync(file.path, JSON.stringify(config));
  const quota = structuredClone(capacity); quota.products[0].quota.pools[0].windows[0].remaining_percent = 10;
  const report = { day: '2026-11-13', capacity: quota };
  const path = paths.join(paths.dirname(file.path), 'report.json'); fs.writeFileSync(path, JSON.stringify(report));
  try {
    const source = render('owner-report', report, { config: file.path });
    for (const value of ['project-specific thresholds', 'example', 'beta', 'gamma', 'var(--warning)', 'var(--success)', 'capacity-0-tab-0', 'capacity-1-tab-0', 'capacity-2-tab-0']) expect(source).toContain(value);
    const selected = render('owner-report', report, { config: file.path, project: 'example' });
    expect(selected).toContain('10% remaining · low'); expect(selected).toContain('var(--warning)');
    expect(selected).not.toContain('project-specific thresholds');
    const writes: string[] = [];
    await assertBudget('saved owner report without observations', () => runCli(['owner-report', '--config', file.path, '--project', 'example', '--input-file', path, '--format', 'html'], text => writes.push(text)));
    directories.push(paths.dirname(writes[0].trim()));
    expect(fs.readFileSync(writes[0].trim(), 'utf8')).toContain('10% remaining · low');
    expect(() => htmlOutput('owner-report', report, { config: file.path, project: 'missing' })).toThrow('Unknown project');
  } finally { file.remove(); }
});
