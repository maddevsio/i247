import { execFileSync } from 'node:child_process';
import { afterEach, expect, it, vi } from 'vitest';
import { runMain } from '../../src/cli/main-entry.js';
import * as api from '../../src/ci/api.js';
import * as contract from '../../src/ci/dispatch-contract.js';
import * as loader from '../../src/config/file.js';
import { mergeResultRef } from '../../src/delivery/merge-result.js';
import { candidateSha as head, configuration, previousSha as base } from '../fixtures/fixture.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));

const pr = 17;
const merge = 'c'.repeat(40), oldMerge = 'd'.repeat(40), oldBase = 'e'.repeat(40), tree = 'f'.repeat(40);
const ref = mergeResultRef({ pr, head, base });
const repository = 'maddevsio/i247';
const commands = ['ci-dispatch', '--config', 'fixture.yaml', '--pr', String(pr), '--sha', head, '--ref', 'feature', '--quiet'];

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

function remote(createdOnFailure: boolean, failure: string) {
  const events: string[] = [];
  let retained = false;
  let failed = false;
  const pull = { state: 'open', mergeable: true, head: { sha: head }, base: { sha: oldBase, ref: 'main' }, merge_commit_sha: oldMerge };
  const branch = { commit: { sha: base } };
  const refs = () => {
    events.push(retained ? 'observe retained' : 'observe absent');
    return retained ? [{ ref, object: { sha: merge } }] : [];
  };
  vi.spyOn(api, 'ciApi').mockImplementation(endpoint => {
    if (endpoint === 'repos/maddevsio/i247') return { default_branch: 'main' };
    if (endpoint.includes('/matching-refs/')) return refs();
    if (endpoint.endsWith(`/pulls/${pr}`)) return pull;
    if (endpoint.endsWith('/branches/main')) return branch;
    if (endpoint.endsWith(`/commits/${oldMerge}`)) return { sha: oldMerge, parents: [{ sha: oldBase }, { sha: head }] };
    if (endpoint.endsWith(`/commits/${merge}`)) return { sha: merge, parents: [{ sha: base }, { sha: head }] };
    if (endpoint.includes('/runs?')) return { total_count: 0, workflow_runs: [] };
    throw new Error(`Unexpected CI observation ${endpoint}`);
  });
  const push = (args: readonly string[]) => {
    expect(args).toEqual(['push', `--force-with-lease=${ref}:`, `https://github.com/${repository}.git`, `${merge}:${ref}`]);
    events.push('push');
    retained = failed || createdOnFailure;
    if (!failed) {
      failed = true;
      throw Object.assign(new Error('Command failed: git push'), { stderr: `${failure}\nerror: failed to push some refs\n` });
    }
    return '';
  };
  vi.mocked(execFileSync).mockReset().mockImplementation((command, args = []) => {
    if (args[0] === 'push') return push(args);
    if (args[0] === 'workflow') {
      expect(args).toEqual(expect.arrayContaining(['--field', `expected_merge=${merge}`]));
      events.push('dispatch');
      return '';
    }
    if (args[0] === 'merge-tree') return tree;
    if (args[0] === 'commit-tree') return merge;
    if (command === 'flock' || args[0] === 'fetch') return '';
    if (args[0] === 'api') return JSON.stringify(api.ciApi(args[1]));
    throw new Error(`Unexpected process ${command} ${args.join(' ')}`);
  });
  return events;
}

it.each([
  { created: false, failure: 'fatal: The requested URL returned error: 500', summary: 'returned error: 500' },
  { created: true, failure: 'remote: Internal Server Error', summary: 'Internal Server Error' },
])('refuses a push 500 and reobserves before an explicit rerun (ref created: $created)', async ({ created, failure, summary }) => {
  const temp = temporaryDirectory('merge-push-');
  const previousExit = process.exitCode;
  const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  const stdout = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  try {
    vi.stubEnv('XDG_CACHE_HOME', temp.path);
    const config = configuration();
    config.root = temp.path;
    config.delivery.freshness = 'merge-result';
    config.githubReadiness!.delivery = config.delivery;
    vi.spyOn(loader, 'loadConfig').mockReturnValue(config);
    vi.spyOn(contract, 'dispatchContractGuidance').mockReturnValue(null);
    const events = remote(created, failure);

    await runMain(commands, 'i247');

    expect(process.exitCode).toBe(2);
    expect(stderr.mock.calls.flat().filter(value => String(value).startsWith('refused:'))).toEqual([
      `refused: Merge-result push to ${repository} failed for ${ref} (${summary}). Outcome uncertain. Rerun the same command to reobserve the ref.\n`,
    ]);
    expect(stdout).not.toHaveBeenCalled();
    expect(events).toEqual(['observe absent', 'observe absent', 'push']);

    process.exitCode = previousExit;
    events.length = 0;
    await runMain(commands, 'i247');
    expect(events[0]).toBe(created ? 'observe retained' : 'observe absent');
    expect(events.filter(event => event === 'push')).toHaveLength(created ? 0 : 1);
    expect(events.filter(event => event === 'dispatch')).toHaveLength(1);
    await runMain(commands, 'i247');
    expect(events.filter(event => event === 'dispatch')).toHaveLength(1);
    expect(process.exitCode).toBe(previousExit);
  } finally {
    process.exitCode = previousExit;
    temp.remove();
  }
});
