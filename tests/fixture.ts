import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig } from '../src/config-file.js';
import type { FactoryConfig } from '../src/config.js';

export const actors = {
  coordinator: { role: 'coordinator', sessionId: 'director' },
  implementer: { role: 'implementer', sessionId: 'builder' },
  reviewer: { role: 'reviewer', sessionId: 'reviewer' },
  acceptor: { role: 'acceptor', sessionId: 'acceptor' },
  observer: { role: 'observer', sessionId: 'observer' },
};

export function configuration(): FactoryConfig {
  return loadConfig(new URL('../examples/factory.yaml', import.meta.url).pathname);
}

/** Isolated target checkout and production state live separately during actual command tests. */
export function verificationWorkspace() {
  const directory = mkdtempSync(join(tmpdir(), 'factory-verification-'));
  const root = join(directory, 'checkout');
  mkdirSync(root);
  return { directory, root, db: join(directory, 'production.sqlite') };
}

/** Shared exact-revision identities for native CI and PR observation tests. */
export const candidateSha = 'a'.repeat(40);
export const previousSha = 'b'.repeat(40);

/** Native Actions wire evidence shared by observer and delivery-gate tests. */
export function nativeCiEvidence() {
  const at = '2026-11-10T18:59:36Z';
  return { source: 'github-actions/gh-api', observed_at: at, repository: 'maddevsio/project-24-7', workflow: 'check.yml', required_jobs: ['check'],
    candidate_sha: candidateSha, identity: 'head' as const, pr: '', requested_run: '', tested_sha: candidateSha,
    run: { id: 42, head_sha: candidateSha, head_branch: 'feature', path: '.github/workflows/check.yml', event: 'push', run_attempt: 1,
      status: 'completed', conclusion: 'success', created_at: at, updated_at: at, html_url: 'https://github.com/run/42' },
    jobs: [{ id: 100, run_id: 42, run_attempt: 1, head_sha: candidateSha, name: 'check', status: 'completed', conclusion: 'success',
      started_at: at, completed_at: at, html_url: 'https://github.com/job/100', runner_name: 'fleet-ci-01', labels: ['linux', 'fleet-ci'] }],
    status: 'success' as const, reason: 'all_jobs_succeeded' };
}
