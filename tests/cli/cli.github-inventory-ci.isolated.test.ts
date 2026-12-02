import { job, reply, run } from '../fixtures/ci-fixture.js';
import { assertBudget } from '../fixtures/github-budget.js';
import * as child from 'node:child_process';
import { it, vi } from 'vitest';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { runCli } from '../../src/cli/cli.js';
import * as loader from '../../src/config/file.js';
import { configuration, candidateSha } from '../fixtures/fixture.js';

it('binds exact-head pinned CI and explicit dispatch with no existing run', async () => {
  const temp = temporaryDirectory('inventory-ci-');
  const config = configuration();
  config.root = temp.path;
  try {
  config.priorities = ['critical', 'high'];
  vi.spyOn(loader, 'loadConfig').mockReturnValue(config);
  const args = ['--config', 'fixture.yaml', '--sha', candidateSha, '--pr', '17', '--ref', 'feature'];
  const pull = { number: 17, state: 'open', head: { sha: candidateSha }, merge_commit_sha: null };
  reply(pull, run, { total_count: 1, jobs: [job] });
  vi.mocked(child.execFileSync).mockReturnValue(JSON.stringify({ total_count: 0, workflow_runs: [] }));
  await assertBudget('pinned exact-head CI', () => runCli(['ci-status', ...args, '--run', '42'], () => {}));
  reply(pull, { total_count: 0, workflow_runs: [] }, { total_count: 0, workflow_runs: [] }, { head: { sha: candidateSha }, base: { ref: 'main' }, mergeable: true }, { behind_by: 0 });
  // Dispatch uses the same boundary, with opaque gh workflow internals kept unknown.
  vi.mocked(child.spawnSync).mockReturnValue({ status: 0, stdout: '' } as ReturnType<typeof child.spawnSync>);
  await assertBudget('dispatch missing CI', () => runCli(['ci-dispatch', ...args], () => {}));
  } finally { temp.remove(); }
});
