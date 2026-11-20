import { prettyJson } from '../output/json.ts';
import { stripAnsiColor } from './ansi-color.ts';
import { bytesPerMebibyte } from '../model/byte-units.ts';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import type { CheckResult, CheckStage } from './check-result.ts';

const diagnosticCharacterLimit = 1_200;
const requiredCoveragePercent = 100;
const checkOutputMebibytes = 16;

export const checkProcessOptions = {
  encoding: 'utf8',
  maxBuffer: checkOutputMebibytes * bytesPerMebibyte,
  timeout: 1_200_000,
} as const;

function reportObject(value: unknown): Record<string, unknown> {
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) return value as Record<string, unknown>;
  return {};
}

function reportItemCount(value: unknown): number {
  if (!Array.isArray(value)) throw new Error('Expected an array in the check report');
  return value.length;
}

type Execute = (command: string, args: string[]) => { status: number | null; stdout?: string; stderr?: string; error?: Error };

export function boundedDiagnostic(output: string): string {
  return stripAnsiColor(output).trim().slice(-diagnosticCharacterLimit) || 'Diagnostic unavailable';
}

/** Exit status determines success; output is diagnostic only. Every stage persists before the next command. */
export function executeStages(result: CheckResult, commands: { name: string; command: string; args: string[] }[], persist: (value: CheckResult) => void,
  execute: Execute = (command, args) => spawnSync(command, args, checkProcessOptions), now = Date.now) {
  let failed = false;
  for (const command of commands) {
    const stage: CheckStage = { name: command.name, status: 'skipped', duration_ms: null, diagnostic: null, metrics: {} };
    result.stages.push(stage);
    if (!failed) {
      stage.status = 'unknown';
      persist(result);
      const start = now();
      const observed = execute(command.command, command.args);
      stage.duration_ms = now() - start;
      stage.status = observed.status === 0 && !observed.error ? 'passed' : 'failed';
      stage.diagnostic = stage.status === 'failed' ? boundedDiagnostic(`${observed.stdout ?? ''}\n${observed.stderr ?? ''}\n${observed.error?.message ?? ''}`) : null;
      failed = stage.status === 'failed';
    }
    persist(result);
  }
  return !failed;
}

/** Reports are optional data, never an alternative success signal. */
export function collectMetrics(result: CheckResult, directory: string, read: (path: string) => unknown = (path) => JSON.parse(readFileSync(path, 'utf8'))): void {
  for (const stage of result.stages) {
    try {
      if (stage.duration_ms === null) continue;
      switch (stage.name) {
        case 'tests': {
          stage.metrics = { statements: 'unavailable', branches: 'unavailable', functions: 'unavailable', lines: 'unavailable' };
          const tests = reportObject(read(`${directory}/tests.json`));
          stage.metrics = { ...stage.metrics, tests: metric(tests.numTotalTests), passed: metric(tests.numPassedTests), failed: metric(tests.numFailedTests) };
          break;
        }
        case 'duplicates': {
          stage.metrics = { findings: reportItemCount(reportObject(read('dist/code-quality/duplicates/jscpd-report.json')).duplicates) };
          break;
        }
        case 'deadcode': {
          stage.metrics = { findings: reportItemCount(reportObject(read('dist/code-quality/deadcode/basta-report.json')).findings) };
          break;
        }
      }
    } catch { /* Absent/malformed reports remain explicitly unavailable in the renderer. */ }
    if (stage.name === 'tests') collectCoverage(stage, read);
  }
}

export function persistCheck(path: string, result: CheckResult): void {
  writeFileSync(path, prettyJson(result));
}

function metric(value: unknown): string | number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 'unavailable';
}

function coverageFailures(coverageReport: Record<string, unknown>, dimensions: string[]) {
  return Object.entries(coverageReport).flatMap(([file, summary]) => file === 'total' ? [] : dimensions.flatMap(name => {
            const pct = coveragePercent(summary, name);
            return typeof pct === 'number' && pct < requiredCoveragePercent ? [`${file}: ${name} ${pct}%`] : [];
          }));
}

function coveragePercent(summary: unknown, dimension: string): unknown {
  return reportObject(reportObject(summary)[dimension]).pct;
}

function collectCoverage(stage: CheckStage, read: (path: string) => unknown) {
      try {
        const coverageReport = reportObject(read('coverage/coverage-summary.json'));
        const dimensions = ['statements', 'branches', 'functions', 'lines'];
        for (const name of dimensions) stage.metrics[name] = metric(coveragePercent(coverageReport.total, name));
        if (stage.status === 'failed' && stage.metrics.failed === 0) {
          const failures = coverageFailures(coverageReport, dimensions);
          if (failures.length) stage.diagnostic = boundedDiagnostic(`Coverage below 100%: ${failures.join('; ')}`);
        }
      } catch { /* Keep available test counts even when coverage is absent. */ }
}
