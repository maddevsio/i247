import type { CheckResult, CheckStage } from '../../src/quality/check-result.js';
import { candidateSha } from './fixture.js';

export function checkFixture(): CheckResult {
  return { version: 1, sha: candidateSha, run: '42', attempt: '1', ref: 'feature', pr: '39',
    expected_stages: ['identity', 'install', 'typecheck', 'lint', 'tests', 'duplicates', 'deadcode', 'build'],
    links: ['https://github.com/run/42'], stages: ['identity', 'install', 'typecheck', 'lint', 'tests', 'duplicates', 'deadcode', 'build'].map(name => checkStage(name)) };
}
export function checkStage(name: string, status: CheckStage['status'] = 'passed'): CheckStage {
  return { name, status, duration_ms: 100, diagnostic: null, metrics: {} };
}
