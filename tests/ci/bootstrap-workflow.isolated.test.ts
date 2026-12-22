import * as child from 'node:child_process';
import { expect, it, vi } from 'vitest';
import { runCli } from '../../src/cli/cli.js';
import * as loader from '../../src/config/file.js';
import { candidateSha, configuration, previousSha } from '../fixtures/fixture.js';

vi.mock('node:child_process', () => ({ spawnSync: vi.fn(), execFileSync: vi.fn() }));

const merge = 'c'.repeat(40);
const pull = {
  state: 'open', head: { sha: candidateSha, ref: 'bootstrap' }, base: { ref: 'main' },
  mergeable: true, merge_commit_sha: merge,
};

function transport(failure: string, stderr: string, tree: unknown, defaultBranch = 'main') {
  vi.mocked(child.execFileSync).mockReturnValue(JSON.stringify({ total_count: 0, workflow_runs: [] }));
  vi.mocked(child.spawnSync).mockImplementation((_command, args) => {
    if (args?.includes('rate_limit')) {
      return { status: 0, stdout: JSON.stringify({ resources: { core: { remaining: 0, reset: 1794407580 } } }) } as ReturnType<typeof child.spawnSync>;
    }
    const endpoint = args?.find(arg => arg.startsWith('repos/'))?.replace(/^repos\/maddevsio\/i247/, '') ?? '';
    if (endpoint.startsWith(failure)) return { status: 1, stderr } as ReturnType<typeof child.spawnSync>;
    const replies: Record<string, unknown> = {
      '': { default_branch: defaultBranch },
      '/pulls/17': pull,
      '/contents/.github/workflows/check.yml?ref=main': { content: Buffer.from('on: { push: {} }').toString('base64') },
      '/branches/default': { commit: { sha: candidateSha } },
      [`/git/trees/${candidateSha}?recursive=1`]: { truncated: false, tree: [] },
      '/branches/main': { commit: { sha: previousSha } },
      [`/compare/main...${candidateSha}`]: { behind_by: 0 },
      [`/commits/${merge}`]: { sha: merge, parents: [{ sha: previousSha }, { sha: candidateSha }] },
      '/git/matching-refs/i247/merge-result/': [],
      [`/git/trees/${previousSha}?recursive=1`]: tree,
    };
    const value = endpoint.includes('/runs?') ? { total_count: 0, workflow_runs: [] } : replies[endpoint];
    if (value === undefined) throw new Error(`Unexpected GitHub request: ${endpoint}`);
    return { status: 0, stdout: JSON.stringify(value) } as ReturnType<typeof child.spawnSync>;
  });
}

async function status(format: string, pr = true, mode = 'merge-result') {
  const config = configuration();
  config.githubReadiness!.delivery = { ...config.githubReadiness!.delivery!, targetBranch: 'main' };
  vi.spyOn(loader, 'loadConfig').mockReturnValue(config);
  const output = vi.fn<(text: string) => void>();
  const candidate = pr ? ['--pr', '17', '--mode', mode] : ['--sha', candidateSha];
  await runCli(['ci-status', '--config', 'fixture.yaml', ...candidate, '--format', format], output);
  return output.mock.calls[0][0];
}

it.each([['/actions/workflows/', 'main', 'merge-result'], ['/contents/', 'default', 'merge-result'], ['/actions/workflows/', 'main', 'head'], ['/contents/', 'main', 'head']])('guides the first workflow after a 404 from %s', async (failure, defaultBranch, mode) => {
  transport(failure, 'gh: Not Found (HTTP 404)', { truncated: false, tree: [] }, defaultBranch);
  const json = await status('json', true, mode);
  expect(JSON.parse(json)).toMatchObject({ next: { state: 'bootstrap-required', command: null } });
  expect(json).toContain('owner-led bootstrap PR route');
  expect(await status('text', true, mode)).toContain('once the workflow is on the default branch');
});

const listing = '/actions/workflows/';
const contents = '/contents/';
const notFound = 'gh: Not Found (HTTP 404)';
const workflowTree = { truncated: false, tree: [{ path: '.github/workflows/check.yml' }] };

it.each([
  { endpoint: contents, stderr: 'gh: Bad credentials (HTTP 401)' },
  { endpoint: contents, stderr: 'gh: secondary rate limit (HTTP 403)' },
  { endpoint: contents, stderr: 'gh: connection reset' },
  { endpoint: contents, stderr: notFound },
  { endpoint: listing, stderr: notFound, tree: { truncated: true, tree: [] } },
  { endpoint: listing, stderr: notFound, pr: false },
  { endpoint: listing, stderr: notFound, mode: 'head' },
  { endpoint: contents, stderr: notFound, mode: 'head' },
])('keeps $endpoint unavailable after $stderr when absence cannot be established', ({ endpoint, stderr, tree = workflowTree, pr, mode }) => {
  transport(endpoint, stderr, tree);
  return expect(status('json', pr, mode).then(JSON.parse)).resolves.toMatchObject({
    status: 'unavailable', reason: 'github_or_payload_unavailable', next: { command: null },
  });
});

it('keeps ordinary head dispatch on the PR head ref when run discovery succeeds', async () => {
  transport('/unexpected', '', workflowTree);
  const json = await status('json', true, 'head');
  expect(JSON.parse(json)).toMatchObject({ status: 'no-run', next: { state: 'needs-ci', ref: 'bootstrap' } });
  expect(json).toContain("--ref 'bootstrap'");
});
