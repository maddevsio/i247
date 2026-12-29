import { readFileSync, lstatSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { CATALOG_SCORE, CHECKS, REQUIRED_SCORE, VERSION } from './profile.ts';

const SEVERITIES = ['critical', 'high', 'medium', 'low', 'info'] as const;
type Severity = typeof SEVERITIES[number];
export type Counts = Record<Severity, number>;
export type Report = { score: number; counts: Counts; locations: string[] };
type Finding = { rule: string; severity: Severity; path: string | null; line: number | null };
type Row = Record<string, unknown>;

export class GateError extends Error {}

export function requireHol(condition: unknown, reason: string): asserts condition {
  if (!condition) throw new GateError(reason);
}

export function object(value: unknown): Row {
  requireHol(typeof value === 'object' && value !== null && !Array.isArray(value), 'malformed scan evidence');
  return value as Row;
}

function rows(value: unknown): Row[] {
  requireHol(Array.isArray(value), 'malformed scan evidence');
  return value.map(object);
}

function integer(value: unknown): number {
  requireHol(typeof value === 'number' && Number.isSafeInteger(value) && value >= 0, 'invalid scan number');
  return value;
}

function flag(value: unknown): boolean {
  requireHol(typeof value === 'boolean', 'invalid scan flag');
  return value;
}

function label(value: unknown): string {
  requireHol(typeof value === 'string', 'invalid scan label');
  return value;
}

export function countsFrom(value: unknown): Counts {
  const row = object(value);
  requireHol(Object.keys(row).length === SEVERITIES.length, 'invalid finding counts');
  const counts = SEVERITIES.map(level => [level, integer(row[level])] as const);
  return Object.fromEntries(counts) as Counts;
}

function oneFinding(row: Row): Finding {
  const severity = SEVERITIES.find(level => level === row.severity);
  requireHol(severity, 'invalid finding severity');
  const rule = label(row.ruleId);
  const path = row.filePath === null ? null : label(row.filePath);
  const line = row.lineNumber === null ? null : integer(row.lineNumber);
  return { rule, severity, path, line };
}

function named(value: unknown, expected: Row): [string, Row][] {
  const entries = rows(value).map(entry => [label(entry.name), entry] as const);
  const names = new Map(entries);
  requireHol(entries.length === names.size && isDeepStrictEqual([...names.keys()].sort(), Object.keys(expected).sort()),
    'incomplete, unexpected or duplicated scan category or check');
  return [...names];
}

function checkPoints(row: Row, maximum: number): number {
  const points = integer(row.points);
  const passed = flag(row.passed);
  label(row.message);
  requireHol(integer(row.maxPoints) === maximum && points <= maximum, 'invalid scan check points');
  requireHol(maximum === 0 || passed === (points === maximum), 'inconsistent scan check result');
  return points;
}

function assessCategory(row: Row, checks: Record<string, number>) {
  let points = 0;
  const maximum = Object.values(checks).reduce((total, value) => total + value, 0);
  const findings: Finding[] = [];
  for (const [name, entry] of named(row.checks, checks)) {
    points += checkPoints(entry, checks[name]);
    findings.push(...rows(entry.findings).map(oneFinding));
  }
  requireHol(integer(row.score) === points && integer(row.max) === maximum, 'inconsistent scan category totals');
  return { points, maximum, findings };
}

function findingKeys(findings: Finding[]): string[] {
  return findings.map(finding => JSON.stringify(finding)).sort();
}

function countsFor(findings: Finding[]): Counts {
  const counts: Counts = { critical: 0, high: 0, medium: 0, low: 0, info: 0 };
  for (const finding of findings) counts[finding.severity]++;
  return counts;
}

function safeLocation(finding: Finding, tracked: ReadonlySet<string>): string {
  const rule = /^[A-Z][A-Z0-9_]{1,79}$/.test(finding.rule) ? finding.rule : 'UNKNOWN_RULE';
  const { path, line } = finding;
  if (!path || !tracked.has(path) || !/^[A-Za-z0-9_./-]+$/.test(path)) return rule;
  return line ? `${rule} ${path}:${line}` : `${rule} ${path}`;
}

export function validateReport(value: unknown, source: string, tracked: ReadonlySet<string>): Report {
  const row = object(value);
  const identity = { schema_version: 'scan-result.v1', tool_version: VERSION, scope: 'repository',
    profile: 'default', pluginDir: source };
  requireHol(Object.entries(identity).every(([key, expected]) => row[key] === expected),
    'scan report scope, version, profile or source mismatch');
  flag(row.policy_pass);
  flag(row.verify_pass);
  const score = integer(row.score);
  requireHol(integer(row.raw_score) === score && integer(row.effective_score) === score, 'invalid scan score');
  const categories = named(row.categories, CHECKS).map(([name, category]) => assessCategory(category, CHECKS[name]));
  const points = categories.reduce((total, category) => total + category.points, 0);
  const maximum = categories.reduce((total, category) => total + category.maximum, 0);
  requireHol(Math.round(points * REQUIRED_SCORE / maximum) === score, 'inconsistent scan score');
  const findings = rows(row.findings).map(oneFinding);
  const counts = countsFrom(object(row.summary).findings);
  requireHol(isDeepStrictEqual(counts, countsFor(findings)), 'inconsistent finding counts');
  requireHol(isDeepStrictEqual(findingKeys(findings), findingKeys(categories.flatMap(category => category.findings))),
    'inconsistent categorized findings');
  return { score, counts, locations: findings.map(finding => safeLocation(finding, tracked)) };
}

export function readReport(path: string, source: string, tracked: ReadonlySet<string>): Report {
  requireHol(lstatSync(path, { throwIfNoEntry: false })?.isFile(), 'missing scan report');
  let data: unknown;
  try { data = JSON.parse(readFileSync(path, 'utf8')); }
  catch { throw new GateError('malformed scan report'); }
  return validateReport(data, source, tracked);
}

export function passed({ score, counts }: Pick<Report, 'score' | 'counts'>): boolean {
  return score === REQUIRED_SCORE && counts.critical === 0 && counts.high === 0;
}

export function summary(report: Report): string {
  const { score, counts, locations } = report;
  const result = passed(report) ? 'PASS' : 'FAIL';
  return [
    `HOL Guard ${VERSION} · ${result} · ${score}/${REQUIRED_SCORE} · catalog ${CATALOG_SCORE} · required ${REQUIRED_SCORE}`,
    SEVERITIES.map(level => `${level[0].toUpperCase()}${level.slice(1)} ${counts[level]}`).join(' · '),
    ...locations,
  ].join('\n');
}
