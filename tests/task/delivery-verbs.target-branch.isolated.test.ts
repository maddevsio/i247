import { fixtureFile, data, run } from '../fixtures/task-verb-fixture.js';
import { mergeResultCandidate } from '../fixtures/delivery/merge-result.js';
import { ciSnapshot } from '../../src/ci/ci.js';
import * as child from 'node:child_process';
import { expect, it, vi } from 'vitest';
import * as api from '../../src/ci/api.js';

it('uses the configured dev branch from PR creation through exact CI and guarded delivery', async () => {
  const c = mergeResultCandidate(vi.mocked(child.execFileSync));
  c.f.config.delivery.targetBranch = 'dev';
  c.f.config.githubReadiness!.delivery.targetBranch = 'dev';
  const main = 'f'.repeat(40), dev = c.f.pull.base.sha;
  const tips = new Map([['main', main], ['dev', dev]]);
  const transport = vi.mocked(child.execFileSync).getMockImplementation()!;
  vi.mocked(child.execFileSync).mockImplementation((...args) => {
    const [operation, subject, ...flags] = args[1] ?? [];
    if (String(subject).includes('/branches/')) return JSON.stringify({ commit: { sha: tips.get(String(subject).split('/').at(-1)!) } });
    if (operation === 'pr' && subject === 'create') {
      c.f.pull.base.ref = flags[flags.indexOf('--base') + 1];
      return c.f.pull.html_url;
    }
    const result = transport(...args);
    if (operation === 'pr' && subject === 'merge') tips.set(c.f.pull.base.ref, c.actual);
    return result;
  });
  const boundary = vi.mocked(api.ciApi).getMockImplementation()!;
  vi.mocked(api.ciApi).mockImplementation(endpoint => endpoint.endsWith('/branches/dev') ? { commit: { sha: tips.get('dev') } } : boundary(endpoint));
  c.observed.head_branch = 'dev';
  const { writeFileSync } = await import('node:fs');
  writeFileSync(fixtureFile.path, JSON.stringify(c.f.config));
  const { runCli } = await import('../../src/cli/cli.js');
  const output = vi.fn<(text: string) => void>();
  await runCli(['config', 'delivery-target', '--config', fixtureFile.path], output);
  const base = output.mock.calls[0][0].trim();
  expect(base).toBe('dev');
  child.execFileSync('gh', ['pr', 'create', '--base', base], { encoding: 'utf8' });
  expect(ciSnapshot(c.f.config, { project: 'example', pr: '17', sha: c.head }))
    .toMatchObject({ status: 'success', base_ref: 'dev', base_sha: dev, tested_sha: c.merge });
  expect(run('deliver', { pr: 17 }, data.actors.coordinator)).toMatchObject({ merged: true, closed: true, verification: { status: 'matched' } });
  expect(Object.fromEntries(tips)).toEqual({ main, dev: c.actual });
});
