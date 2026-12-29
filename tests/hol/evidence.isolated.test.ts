import { expect, it, vi } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import * as child from 'node:child_process';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { ACTION, POLICY, VERSION } from '../../tools/hol/profile.ts';
import { readReuse, record, verified } from '../../tools/hol/evidence.ts';

vi.mock('node:child_process', { spy: true });

const repo = 'fixture/repository';
const tree = 'a'.repeat(40);
const link = `https://github.com/${repo}/actions/runs/42/attempts/3`;
const counts = { critical: 0, high: 0, medium: 0, low: 0, info: 0 };
const attempt = { id: 42, run_attempt: 3, path: '.github/workflows/check.yml@refs/heads/dev', status: 'completed', conclusion: 'success' };
const match = { tree, run: '42', attempt: '3', action: ACTION, version: VERSION, policy: POLICY, score: 100, counts };

it('reuses only the exact tree, pin, policy and successful workflow attempt', () => {
  const directory = temporaryDirectory('hol-reuse-');
  const env = { GITHUB_REPOSITORY: repo, HOL_DELIVERED_RUN: link, GITHUB_RUN_ID: '99' };
  const command = vi.mocked(child.spawnSync);
  const mockRun = (run: unknown) => command.mockReturnValueOnce({
    stdout: Buffer.from(JSON.stringify(run)), status: 0,
  } as ReturnType<typeof child.spawnSync>);
  const check = (result: unknown, artifact?: unknown) => {
    mockRun(result);
    if (artifact !== undefined) {
      writeFileSync(join(directory.path, 'evidence.json'), JSON.stringify(artifact));
      mockRun({});
    }
    return readReuse(tree, directory.path, env);
  };
  try {
    expect(readReuse(tree, directory.path, {})).toBeUndefined();
    expect(readReuse(tree, directory.path, { ...env, GITHUB_RUN_ID: '42' })).toBeUndefined();
    expect(readReuse(tree, directory.path, { ...env, GITHUB_REPOSITORY: 'other/fixture' })).toBeUndefined();
    expect(check(attempt, match)).toEqual({ score: 100, counts, locations: [], run: '42', attempt: '3' });
    for (const field of ['tree', 'run', 'attempt', 'action', 'version', 'policy', 'score'] as const) {
      expect(check(attempt, { ...match, [field]: 'stale' })).toBeUndefined();
    }
    expect(check(attempt, { ...match, score: 99 })).toBeUndefined();
    expect(check(attempt, { ...match, counts: {} })).toBeUndefined();
    expect(check(attempt, { notes: 'a'.repeat(5000) })).toBeUndefined();
    for (const [key, value] of Object.entries({ id: 43, run_attempt: 2, path: null, status: 'in_progress', conclusion: 'failure' })) {
      expect(check({ ...attempt, [key]: value })).toBeUndefined();
    }
    expect(check({ ...attempt, path: '.github/workflows/other.yml' })).toBeUndefined();
    const missing = temporaryDirectory('hol-reuse-missing-');
    try {
      mockRun(attempt);
      mockRun({});
      expect(readReuse(tree, missing.path, env)).toBeUndefined();
    } finally { missing.remove(); }
  } finally { command.mockRestore(); directory.remove(); }
});

it('records only sanitized evidence when a GitHub run and attempt are available', () => {
  const directory = temporaryDirectory('hol-record-');
  try {
    const output = join(directory.path, 'output');
    const report = { score: 100, counts, locations: ['PRIVATE_SOURCE'] };
    for (const key of ['GITHUB_OUTPUT', 'GITHUB_RUN_ID', 'GITHUB_RUN_ATTEMPT', 'RUNNER_TEMP']) {
      const env = { GITHUB_OUTPUT: output, GITHUB_RUN_ID: '42', GITHUB_RUN_ATTEMPT: '3', RUNNER_TEMP: directory.path };
      record(tree, report, { ...env, [key]: '' });
    }
    verified({});
    const env = { GITHUB_OUTPUT: output, GITHUB_RUN_ID: '42', GITHUB_RUN_ATTEMPT: '3', RUNNER_TEMP: directory.path };
    record(tree, report, env);
    verified(env);
    const [artifact, confirmation] = readFileSync(output, 'utf8').trim().split('\n');
    expect(confirmation).toBe('verified=true');
    const content = readFileSync(artifact.slice('evidence='.length), 'utf8');
    expect(JSON.parse(content) as unknown).toEqual(match);
    expect(content).not.toContain('PRIVATE_SOURCE');
  } finally { directory.remove(); }
});
