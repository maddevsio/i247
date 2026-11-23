import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { parseCheckResult, type CheckResult, type CheckStage } from '../../src/quality/check-result.js';
import { candidateSha } from './fixture.js';

export function checkFixture(): CheckResult {
  return { version: 1, sha: candidateSha, run: '42', attempt: '1', ref: 'feature', pr: '39',
    expected_stages: ['identity', 'install', 'typecheck', 'lint', 'tests', 'duplicates', 'deadcode', 'build'],
    links: ['https://github.com/run/42'], stages: ['identity', 'install', 'typecheck', 'lint', 'tests', 'duplicates', 'deadcode', 'build'].map(name => checkStage(name)) };
}
export function checkStage(name: string, status: CheckStage['status'] = 'passed'): CheckStage {
  return { name, status, duration_ms: 100, diagnostic: null, metrics: {} };
}


const reportIdentitySchema = z.object({ sha: z.string(), run: z.string(), attempt: z.string() });

export function readCheckResult(path: string): CheckResult {
  const raw: unknown = JSON.parse(readFileSync(path, 'utf8'));
  const result = parseCheckResult(raw, reportIdentitySchema.parse(raw));
  if (!result) throw new Error('Invalid CI result emitted by the runner');
  return result;
}
