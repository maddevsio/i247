import { parse, stringify } from 'yaml';
import { afterAll } from 'vitest';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { temporaryDirectory } from './temp-directory.js';
import { readTrackedConfig as loadConfig } from '../../src/config/tracked-config.js';
import type { FactoryConfig } from '../../src/config/config.js';
import { defaultPolicy } from '../../src/config/policy.js';

export const actors = {
  coordinator: { role: 'coordinator', sessionId: 'director' },
  implementer: { role: 'implementer', sessionId: 'builder' },
  reviewer: { role: 'reviewer', sessionId: 'reviewer' },
  acceptor: { role: 'acceptor', sessionId: 'acceptor' },
  observer: { role: 'observer', sessionId: 'observer' },
};

export function configuration(): FactoryConfig {
  const config = loadConfig(new URL('./factory.yaml', import.meta.url).pathname);
  config.projects = { example: config.projects.i247 ?? config.projects.example };
  // Generic scenarios keep schema defaults independent of the installation policy.
  config.policy = { ...defaultPolicy };
  config.projects.example.policy = { ...defaultPolicy };
  config.projects.example.delivery = { freshness: 'head-contains-base' };
  config.projects.example.githubReadiness!.delivery = config.projects.example.delivery;
  config.projects.example.ci = { runners: 1, precedence: 'always', staleQueuedMinutes: 60, localCheck: 'full' };
  config.projects.example.priorities = ['high', 'medium', 'low'];
  config.projects.example.githubReadiness!.testFixture = true;
  config.projects.example.githubReadiness!.taskDefaults!.outcomes = [
    { id: 'TASK-RESULT', meaning: 'Assigned worker result', source: 'result', next: 'Owner records evidence', requiredForDelivery: true },
    { id: 'TASK-CHECK', meaning: 'Exact candidate CI', source: 'ci', next: 'Observe checks', requiredForDelivery: true },
    { id: 'TASK-REVIEW', meaning: 'Independent review', source: 'review', next: 'Independent review required', requiredForDelivery: true },
    { id: 'TASK-ACCEPTANCE', meaning: 'Independent acceptance', source: 'decision', next: 'Acceptor records decision', requiredForDelivery: true },
  ];
  delete config.projects.example.githubReadiness!.decisions;
  config.projects.example.githubReadiness!.decisionRoles = { review: ['reviewer'], acceptance: ['acceptor'] };
  // Unit scenarios opt into controlled sources instead of the machine's live Fleet.
  delete config.projects.example.githubReadiness!.stateLabels;
  delete config.projects.example.githubReadiness!.issueStateLabels;
  delete config.capacitySource;
  delete config.projects.example.operatingRules;
  delete config.projects.example.workflow;
  delete config.projects.example.operational;
  delete config.projects.example.sensors;
  delete config.projects.example.capacity.throttle;
  return config;
}

/** Shared exact-revision identities for native CI and PR observation tests. */
export const candidateSha = 'a'.repeat(40);
export const previousSha = 'b'.repeat(40);

/** Native Actions wire evidence shared by observer and delivery-gate tests. */
export function nativeCiEvidence() {
  const at = '2026-11-10T18:59:36Z';
  return { source: 'github-actions/gh-api', observed_at: at, repository: 'maddevsio/i247', workflow: 'check.yml', required_jobs: ['check'],
    strategy: 'head-contains-base' as const, base_sha: null, project: 'example', candidate_sha: candidateSha, identity: 'head' as const, pr: '', requested_run: '', tested_sha: candidateSha,
    run: { id: 42, head_sha: candidateSha, head_branch: 'feature', path: '.github/workflows/check.yml', event: 'push', run_attempt: 1,
      status: 'completed', conclusion: 'success', created_at: at, updated_at: at, html_url: 'https://github.com/run/42' },
    jobs: [{ id: 100, run_id: 42, run_attempt: 1, head_sha: candidateSha, name: 'check', status: 'completed', conclusion: 'success',
      started_at: at, completed_at: at, html_url: 'https://github.com/job/100', runner_name: 'fleet-ci-01', labels: ['linux', 'fleet-ci'] }],
    status: 'success' as const, reason: 'all_jobs_succeeded' };
}

/** Isolated trusted configuration for mocked GitHub command boundaries. */
export function fixtureConfigFile() {
  const directory = temporaryDirectory('factory-config-');
  const path = join(directory.path, 'config.json');
  writeFileSync(path, JSON.stringify(configuration()));
  return { path, remove: directory.remove };
}

/** Materialize the multi-target example with isolated context documents. */
export function twoTargetConfigFile() {
  const temp = temporaryDirectory('example-targets-');
  const path = join(temp.path, 'examples', 'two-target.yaml');
  mkdirSync(join(temp.path, 'examples'));
  const config = parse(readFileSync('examples/two-target.yaml', 'utf8'));
  for (const [id, project] of Object.entries(config.projects) as [string, FactoryConfig['projects'][string]][]) {
    project.root = `../targets/${id}`;
    project.delivery = { freshness: 'head-contains-base' };
  }
  writeFileSync(path, stringify(config));
  for (const target of ['alpha', 'beta']) {
    const root = join(temp.path, 'targets', target);
    mkdirSync(join(root, 'docs'), { recursive: true });
    writeFileSync(join(root, 'README.md'), 'Entry');
    writeFileSync(join(root, 'docs/architecture.md'), 'Architecture');
  }
  return { path, remove: temp.remove };
}


/** Own a neutral CLI config for the lifetime of the calling test file. */
export function scopedConfigFile() {
  const file = fixtureConfigFile();
  afterAll(file.remove);
  return file;
}
