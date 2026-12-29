import { expect, it } from 'vitest';
import { join } from 'node:path';
import { symlinkSync, writeFileSync } from 'node:fs';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { CHECKS, VERSION } from '../../tools/hol/profile.ts';
import { passed, readReport, summary, validateReport } from '../../tools/hol/verdict.ts';

const source = '/snapshot';
const tracked = new Set(['tests/fixture.ts']);
const findings = [
  { ruleId: 'FIXTURE_RULE', severity: 'high', filePath: 'tests/fixture.ts', lineNumber: 5 },
  { ruleId: 'NEXT_RULE', severity: 'critical', filePath: 'tests/fixture.ts', lineNumber: null },
  { ruleId: 'unsafe identifier', severity: 'low', filePath: null, lineNumber: null },
  { ruleId: 'ESCAPED', severity: 'info', filePath: '/outside', lineNumber: 0 },
  { ruleId: 'SPACE', severity: 'medium', filePath: 'tests/file space.ts', lineNumber: 3 },
];

function actualShape() {
  const categories = Object.entries(CHECKS).map(([name, check]) => {
    const score = Object.values(check).reduce((sum, points) => sum + points, 0);
    return { name, score, max: score, checks: Object.entries(check).map(([label, points]) =>
      ({ name: label, points, maxPoints: points, passed: true, message: '', findings: [] as typeof findings })) };
  });
  return {
    schema_version: 'scan-result.v1', tool_version: VERSION, scope: 'repository', profile: 'default', pluginDir: source,
    score: 100, raw_score: 100, effective_score: 100, policy_pass: true, verify_pass: true,
    categories, findings: [] as typeof findings, summary: { findings: { critical: 0, high: 0, medium: 0, low: 0, info: 0 } },
  };
}

it('accepts the pinned complete clean shape and rejects the measured 40/52 baseline', () => {
  const raw = actualShape();
  expect(raw.categories.map(category => category.checks.length)).toEqual([10, 5, 4, 2]);
  expect(summary(validateReport(raw, source, tracked))).toContain('PASS · 100/100');
  const [security, , , quality] = raw.categories;
  security.score = 9;
  quality.score = 5;
  const secrets = Array.from({ length: 20 }, (_, index) => ({ ...findings[0], lineNumber: index + 1 }));
  const execution = [{ ...findings[0], ruleId: 'DANGEROUS_DYNAMIC_EXECUTION', lineNumber: 21 }];
  Object.assign(security.checks[2], { passed: false, points: 0, findings: secrets });
  Object.assign(quality.checks[0], { passed: false, points: 0, findings: execution });
  Object.assign(raw, { score: 77, raw_score: 77, effective_score: 77, findings: [...secrets, ...execution] });
  raw.summary.findings.high = 21;
  expect(summary(validateReport(raw, source, tracked))).toContain('FAIL · 77/100');
});

it('blocks elevated findings despite perfect score and omits unsafe diagnostic details', () => {
  const raw = actualShape();
  raw.categories[0].checks[3].findings = findings;
  raw.findings = findings;
  raw.summary.findings = { critical: 1, high: 1, medium: 1, low: 1, info: 1 };
  const report = validateReport(raw, source, new Set([...tracked, 'tests/file space.ts']));
  expect(passed(report)).toBe(false);
  expect(passed({ ...report, counts: { ...report.counts, critical: 0 } })).toBe(false);
  expect(report.locations).toEqual(['FIXTURE_RULE tests/fixture.ts:5', 'NEXT_RULE tests/fixture.ts', 'UNKNOWN_RULE', 'ESCAPED', 'SPACE']);
  raw.findings = raw.findings.slice(1);
  expect(() => validateReport(raw, source, tracked)).toThrow('inconsistent finding counts');
  raw.summary.findings.high = 0;
  expect(() => validateReport(raw, source, tracked)).toThrow('inconsistent categorized findings');
});

it('rejects omitted, duplicate, null, and misreported categories and checks', () => {
  const raw = actualShape();
  const [security, ...rest] = raw.categories;
  const [first, ...checks] = security.checks;
  for (const categories of [
    raw.categories.slice(1), [security, ...rest.slice(1), security], [null, ...rest],
    [{ ...security, checks: [] }, ...rest], [{ ...security, checks }, ...rest],
    [{ ...security, checks: [first, first, ...checks.slice(1)] }, ...rest],
    [{ ...security, checks: [null, ...checks] }, ...rest],
    [{ ...security, checks: null }, ...rest], [{ ...security, name: 'Unknown' }, ...rest],
  ]) expect(() => validateReport({ ...raw, categories }, source, tracked)).toThrow();
  for (const bad of [{ maxPoints: 4 }, { points: 4 }, { passed: false }, { message: null }]) {
    const categories = [{ ...security, checks: [{ ...first, ...bad }, ...checks] }, ...rest];
    expect(() => validateReport({ ...raw, categories }, source, tracked)).toThrow();
  }
  expect(() => validateReport({ ...raw, categories: [{ ...security, score: 99 }, ...rest] }, source, tracked)).toThrow('category totals');
  expect(() => validateReport({ ...raw, categories: [{ ...security, max: 99 }, ...rest] }, source, tracked)).toThrow('category totals');
});

it('refuses malformed fields, score mismatches and unsafe report files', () => {
  const raw = actualShape();
  for (const invalid of [
    null, [], 'text', { ...raw, scope: 'plugin' }, { ...raw, raw_score: 99 }, { ...raw, effective_score: 99 },
    { ...raw, score: 98, raw_score: 98, effective_score: 98 }, { ...raw, verify_pass: 1 },
    { ...raw, score: -1 }, { ...raw, score: 1.5 }, { ...raw, score: '100' }, { ...raw, findings: null },
    { ...raw, findings: [{ ...findings[0], severity: 'unknown' }] }, { ...raw, summary: { findings: {} } },
  ]) expect(() => validateReport(invalid, source, tracked)).toThrow();
  const directory = temporaryDirectory('hol-report-');
  try {
    const path = join(directory.path, 'report.json');
    expect(() => readReport(path, source, tracked)).toThrow('missing scan report');
    writeFileSync(path, '{bad');
    expect(() => readReport(path, source, tracked)).toThrow('malformed scan report');
    writeFileSync(path, JSON.stringify(raw));
    expect(readReport(path, source, tracked).score).toBe(100);
    const link = join(directory.path, 'link');
    symlinkSync(path, link);
    expect(() => readReport(link, source, tracked)).toThrow('missing scan report');
  } finally { directory.remove(); }
});
