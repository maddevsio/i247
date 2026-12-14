import { mergeCheckSteps } from '../fixtures/ci-evidence.js';
import { job, reply, run } from '../fixtures/ci-fixture.js';
import * as childProcess from 'node:child_process';
import { writeFileSync, rmSync } from 'node:fs';
import { afterAll, expect, it, vi } from 'vitest';
import { runCli } from '../../src/cli/cli.js';
import { ciModeSchema } from '../../src/ci/evidence.js';
import { mergeResultTitle } from '../../src/ci/merge-result.js';
import { candidateSha as head, previousSha as base, scopedConfigFile } from '../fixtures/fixture.js';

const config = scopedConfigFile();
const requestPath = config.path + '.request.json';
afterAll(() => rmSync(requestPath, { force: true }));
const merge = 'c'.repeat(40);

it.each(ciModeSchema.options)('observes advertised %s identity through flags and JSON', async mode => {
  const tested = mode === 'head' ? head : merge;
  const mergeJobs = { total_count: 1, jobs: [{ ...job, steps: mergeCheckSteps() }] };
  for (const json of [false, true]) {
    reply({ state: 'open', mergeable: true, head: { sha: head }, base: { sha: base, ref: 'main', repo: { default_branch: 'main' } }, merge_commit_sha: merge });

    if (mode === 'merge-result') reply({ ...run, event: 'workflow_dispatch', display_title: mergeResultTitle('4', merge, head, base, false) },
      mergeJobs, { sha: merge, parents: [{ sha: base }, { sha: head }] }, mergeJobs);
    else reply({ ...run, head_sha: mode === 'pr-merge' ? merge : head,
      event: mode === 'pr-merge' ? 'pull_request' : 'workflow_dispatch', display_title: mergeResultTitle('4', merge, head, base, false) },
    { total_count: 1, jobs: [{ ...job, head_sha: mode === 'pr-merge' ? merge : head }] });
    const payload = { config: config.path, sha: head, pr: '4', ref: 'feature', run: '42', mode };
    writeFileSync(requestPath, JSON.stringify(payload));
    const args = json ? ['--input', requestPath] : Object.entries(payload).flatMap(([key, value]) => ['--' + key, value]);
    const output = vi.fn<(text: string) => void>();
    await runCli(['ci-status', '--format', 'json', ...args], output);
    expect(JSON.parse(output.mock.calls[0][0])).toMatchObject({ status: 'success', identity: mode, tested_sha: tested });
  }
});

it('generates help and schema vocabulary from the runtime definition', async () => {
  const output = vi.fn<(text: string) => void>();
  await runCli(['ci-status', '--schema'], output);
  expect(JSON.parse(output.mock.calls[0][0]) as unknown).toHaveProperty(['input', 'properties', 'mode', 'enum'], ciModeSchema.options);
  await runCli(['ci-status', '--help'], output);
  expect(output.mock.calls.at(-1)![0]).toContain('--mode ' + ciModeSchema.options.join('|'));
  await runCli(['ci-dispatch', '--schema'], output);
  expect(JSON.parse(output.mock.calls.at(-1)![0])).not.toHaveProperty('input.properties.mode');
});

it.each(['merge', 'unknown'])('rejects %s before any GitHub call with the allowed identities', mode => {
  expect(() => runCli(['ci-status', '--config', config.path, '--sha', head, '--mode', mode], vi.fn()))
    .toThrow('"head"|"pr-merge"|"merge-result"');
  expect(() => runCli(['ci-dispatch', '--config', config.path, '--sha', head, '--pr', '4', '--ref', 'feature', '--mode', mode], vi.fn()))
    .toThrow('Unrecognized key: "mode"');
  expect(childProcess.spawnSync).not.toHaveBeenCalled();
});
