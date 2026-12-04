import { throwExternalFailure } from '../fixtures/input/external-failure.js';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { afterEach, expect, it, vi } from 'vitest';
import { canonicalState } from '../fixtures/github-fixture.js';

vi.mock('../../src/cli/cli.js', () => ({ runCli: vi.fn() }));
afterEach(() => { process.exitCode = undefined; vi.restoreAllMocks(); });

it('prints expected refusals on one stderr line with exit 2 and preserves unexpected failures', async () => {
  for (const expected of ['domain', 'schema', 'rate-limit', 'reserve', 'argument', 'unexpected', 'non-error', 'internal-code', 'internal-syntax', 'unavailable']) {

    vi.resetModules();
    const { error, runCli } = await entryFailure(expected);

    vi.mocked(runCli).mockImplementation(() => throwExternalFailure(error));
    const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const stdout = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    if (!['unexpected', 'non-error', 'internal-code', 'internal-syntax'].includes(expected)) {
      await import('../../src/main.js');
      expect(stderr.mock.calls).toEqual([[entryStderr(expected)], ['github calls: 0 (writes 0) · REST 0 · GraphQL 0 · graphql points: 0\n']]);

      expect(process.exitCode).toBe(2);
    } else {
      await expect(import('../../src/main.js')).rejects.toBe(error);
      expect(stderr.mock.calls).toEqual([['github calls: 0 (writes 0) · REST 0 · GraphQL 0 · graphql points: 0\n']]);
      expect(process.exitCode).toBeUndefined();
    }
    expect(stdout).not.toHaveBeenCalled();
    process.exitCode = undefined;
    vi.restoreAllMocks();
  }
});

it.each(['read', 'write', 'history'] as const)('reports the publication %s budget with exit 2 on one stderr line', async mode => {
  vi.resetModules();
  const { readCoreRecord } = await import('../../src/config/state/core-record.js');
  const { assertBodyBudget } = await import('../../src/github/body-budget.js');
  const { boundHistory } = await import('../../src/publication/github-history.js');
  const { runCli } = await import('../../src/cli/cli.js');
  const directory = temporaryDirectory('publication-entry-budget-');
  const path = join(directory.path, 'state.json');
  const large = 'x'.repeat(65537);
  writeFileSync(path, large);
  const state = canonicalState();
  state.requests = Array.from({ length: 31 }, (_, i) => ({ id: `pending-${i}`, digest: 'a'.repeat(64),
    publication: { pr: 17, sha: 'a'.repeat(40), workCycle: 1, status: 'pending', error: null } }));
  vi.mocked(runCli).mockImplementation(() => {
    if (mode === 'read') readCoreRecord(path, 65536);
    else if (mode === 'write') assertBodyBudget(large);
    else boundHistory(state);
  });
  const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  try {
    await import('../../src/main.js');
    const diagnostics = {
      read: 'Core state exceeds its finite area byte budget; preserve original and recover explicitly',
      write: 'Body exceeds 65536-byte cap; reduce unreferenced content before retry',
      history: 'Metadata requests limit 30: all remaining entries are pending or referenced',
    };
    expect(stderr.mock.calls).toEqual([[`refused: ${diagnostics[mode]}\n`], ['github calls: 0 (writes 0) · REST 0 · GraphQL 0 · graphql points: 0\n']]);
    expect(process.exitCode).toBe(2);
  } finally { directory.remove(); }
});
async function entryFailure(expected: string) {
  const { GithubReserve, VerbRefusal } = await import('../../src/model/verb-refusal.js');
  const { runCli } = await import('../../src/cli/cli.js');
  const { GithubRateLimit } = await import('../../src/github/github-process.js');
  const { z } = await import('zod');
  const schema = z.object({ profiles: z.object({ default: z.object({ effort: z.string() }) }) }).safeParse({ profiles: { default: { effort: 7 } } });
  const chooseError = () => {
    if (expected === 'unavailable') return new VerbRefusal('GitHub unavailable (HTTP 503); retry the same command');
    if (expected === 'internal-syntax') return new SyntaxError('Internal parsing failure');
    if (expected === 'non-error') return 'Unexpected thrown value';
    if (expected === 'internal-code') return Object.assign(new Error('Internal I/O failure'), { code: 'EIO' });
    if (expected === 'argument') return Object.assign(new Error('Unknown option --bad'), { code: 'ERR_PARSE_ARGS_UNKNOWN_OPTION' });
    if (expected === 'reserve') return new GithubReserve('GitHub reserve: 1499 left < 1500, resets 14:33');
    if (expected === 'rate-limit') return new GithubRateLimit('GitHub rate limit: 0 left, resets 14:33');
    if (expected === 'schema') return schema.error;
    if (expected === 'domain') return new VerbRefusal('Delivery blocked:\nMissing result\r\nReview required');
    return new Error('Transport failed');
  };
  return { error: chooseError(), runCli };
}

function entryStderr(expected: string) {
  if (expected === 'unavailable') return 'GitHub unavailable (HTTP 503); retry the same command\n';
  if (expected === 'argument') return 'refused: Unknown option --bad\n';
  if (expected === 'reserve') return 'GitHub reserve: 1499 left < 1500, resets 14:33\n';
  if (expected === 'rate-limit') return 'GitHub rate limit: 0 left, resets 14:33\n';
  if (expected === 'domain') return 'refused: Delivery blocked: Missing result Review required\n';
  return 'refused: profiles.default.effort: Invalid input: expected string, received number\n';
}

it('renders transient refusal with a shell-quoted retry command and exit 2', async () => {
  vi.resetModules();
  const { runCli } = await import('../../src/cli/cli.js');
  const { GithubTransient } = await import('../../src/github/github-limit-error.js');
  vi.mocked(runCli).mockImplementation(() => { throw new GithubTransient('GitHub temporarily unavailable'); });
  const argv = process.argv;
  process.argv = ['node', 'main', 'deliver', '--session', "owner's"];
  const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  try {
    await import('../../src/main.js');
    expect(stderr.mock.calls[0][0]).toContain("refused: GitHub temporarily unavailable; retry: ");
    expect(stderr.mock.calls[0][0]).toContain("'deliver' '--session'");
    expect(process.exitCode).toBe(2);
  } finally { process.argv = argv; }
});
