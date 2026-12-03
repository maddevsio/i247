import { writeFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { ciApi } from '../../src/ci/ci-api.js';
import { nativeCiEvidence } from '../fixtures/fixture.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';

it('reads a full workflow-history page larger than one MiB through the process boundary', () => {
  const directory = temporaryDirectory('ci-large-history-');
  const run = nativeCiEvidence().run;
  const page = { total_count: 100, workflow_runs: Array.from({ length: 100 }, (_, index) => ({ ...run, id: index + 1, head_commit: { message: 'x'.repeat(12000) } })) };
  writeFileSync(directory.path + '/runs.json', JSON.stringify(page));
  writeFileSync(directory.path + '/gh', "#!/usr/bin/env node\nprocess.stdout.write(require('node:fs').readFileSync(__dirname + '/runs.json'));\n", { mode: 0o755 });
  vi.stubEnv('PATH', directory.path + ':' + process.env.PATH);
  try {
    const observed = ciApi('repos/fixture/repo/actions/workflows/check.yml/runs?per_page=100&page=1') as typeof page;
    expect(observed.total_count).toBe(100);
    expect(observed.workflow_runs.at(-1)!.id).toBe(100);
  } finally { vi.unstubAllEnvs(); directory.remove(); }
});
