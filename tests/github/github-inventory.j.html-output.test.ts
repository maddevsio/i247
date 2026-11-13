import { assertBudget } from '../fixtures/github-budget.js';
import inventory from '../../src/github/github-inventory.json' with { type: 'json' };
import { capacityResultSchema } from '../../src/capacity/capacity-schema.js';
import { cliInput } from '../../src/cli/cli-input.js';
import { htmlBars, htmlDocument, escapeHtml } from '../../src/output/html.js';
import { htmlOutput } from '../../src/output/html-output.js';
import { runCli } from '../../src/cli/cli.js';
import { showOwnerReport } from '../../src/bootstrap/owner-report.js';
import * as fs from 'node:fs';
import * as paths from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { tmpdir } from 'node:os';

const directories: string[] = [];
afterEach(() => { directories.splice(0).forEach(path => fs.rmSync(path, { recursive: true, force: true })); });
function render(command: string, snapshot: unknown) {
  const path = htmlOutput(command, snapshot).trim(); directories.push(paths.dirname(path));
  expect(path).toMatch(/^\/.*\.html$/);
  const source = fs.readFileSync(path, 'utf8');
  expect(source).toMatch(/^<!doctype html>/);
  expect(source).not.toMatch(/<[^>]+(?:src|href)=|<script|@import|url\(|\bvh\b|height:\s*100%|background:|padding:\s*\d+px\s+\d*[1-9]\d*px/);
  for (const value of source.matchAll(/(?:color|fill|background):?="?([^;">]+)/g)) expect(value[1]).toMatch(/^var\(--/);
  return source;
}
const capacity = capacityResultSchema.parse({ source: 'builtin', status: 'unknown', reason: null, observed_at: null, freshness: 'stale', cached: false,
  github: { remaining: 127, limit: 5000, resets_at: '2026-11-13T10:00:00Z' }, githubGraphql: { remaining: 8, limit: 0, resets_at: '2026-11-13T11:00:00Z' },
  products: [{ product: 'codex', quota: { status: 'unknown', reason: null, source: null, observed_at: null, ordinary_usage_allowed: false, freshness: 'last_known', age_seconds: 720,
    pools: [{ windows: [{ window_minutes: 300, used_percent: 61, remaining_percent: 39, resets_at: '2026-11-13T12:00:00Z', state: 'open' }, { window_minutes: null, used_percent: null, remaining_percent: null, resets_at: null, state: 'expired_window' }], credits: { has_credits: true, unlimited: false } }] } }] });

it('renders quota windows, raw credits, freshness and independent GitHub counts without inferring unknowns', () => {
  const source = render('capacity', capacity);
  for (const fact of ['39% remaining', '127/5000', '8/0', '2026-11-13T12:00:00Z', 'last_known', 'has_credits', '720', 'unknown% remaining']) expect(source).toContain(fact);
  expect(render('capacity', { ...capacity, products: [{ ...capacity.products[0], quota: { ...capacity.products[0].quota, freshness: null } }], github: null, githubGraphql: undefined })).toContain('unavailable');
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
  const tasks = [base, { ...base, labels: ['waiting'] }, { ...base, dependencies: { complete: false, items: [] } },
    { ...base, dependencies: { complete: true, items: [{ satisfied: false }] } }, { ...base, startedAt: 'today' }, { ...base, labels: ['ready'] },
    { ...base, pr: { number: 123, head: 'abcdef' }, readiness: { stateLabel: { state: 'ready-to-deliver' }, readiness: 'ready' } },
    { ...base, pr: { number: 124, head: 'defabc' }, next: { actor: 'coordinator', action: 'Obtain independent review' } },
    { ...base, pr: { number: 125, head: 'fedcba' } }].map((task, index) => ({ ...task, issue: index + 1 }));
  const board = { tasks, findings: [{ number: 29, title: 'Finding <x>', rows: [{ state: 'fixing', seen: 7 }] }] };
  const source = render('board', board);
  for (const fact of ['#123 @ abcdef', '#125 @ fedcba', 'Review / acceptance', 'Ready to deliver', 'Blocked / waiting', 'low', 'fixing', '&lt;img src=x&gt;']) expect(source).toContain(fact);
  expect(source).not.toContain('<img');
  expect(render('board', { tasks: [], findings: [] })).toContain('0 tasks');
});

it('builds the owner report from supplied receipts only and makes missing observations explicit', () => {
  const source = render('owner-report', { day: '2026-11-13', capacity, board: { tasks: [{ issue: 8, pr: { number: 108 }, readiness: { readiness: 'pending' } }, { issue: 9, pr: { number: 109 } }, { issue: 10, pr: null }], findings: [{ number: 99, rows: [{ state: 'fixing' }, { state: 'closed' }] }] }, tasks: [
    { issue: 1, delivery: { pr: 101, sha: 'a'.repeat(40), at: '2026-11-13T12:00:00Z' }, pull: { number: 101 }, ci: { status: 'pending' } },
    { issue: 2, delivery: { pr: 102, sha: 'b'.repeat(40), at: '2026-11-13T10:00:00Z' } },
    { issue: 3, ci: {} }, { issue: 4, delivery: { pr: 104, sha: 'c'.repeat(40), at: '2026-11-12T10:00:00Z' } },
  ] });
  expect(source.indexOf('10:00:00Z')).toBeLessThan(source.indexOf('12:00:00Z'));
  expect(source).toContain('pending'); expect(source).toContain('fixing'); expect(source).not.toContain('2026-11-12');
  expect(render('owner-report', { day: '2026-11-13' })).toContain('Unavailable: delivered');
  expect(render('owner-report', { day: '2026-11-13', board: {} })).toContain('Unavailable: board finding');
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
