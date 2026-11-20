import { z } from 'zod';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import { prepareQueueMerge } from '../../src/ci/queue-merge.js';
import { configuration } from '../fixtures/fixture.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';

vi.mock('node:fs', async original => ({ ...await original<typeof fs>(), linkSync: vi.fn() }));
const persistedPlan = z.object({ pr: z.int(), merge: z.string() });

const actualFs = await vi.importActual<typeof fs>('node:fs');
vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
const original = 'a'.repeat(40), base = 'b'.repeat(40), merge = 'c'.repeat(40), tree = 'd'.repeat(40);
let temp: ReturnType<typeof temporaryDirectory>;
let remote: string;
let problem: string;
let repository: string;
let draft: boolean;
let observeCount: number;
let settings: ReturnType<typeof configuration>['delivery']['queue'];
const run = (requestedBase = base) => prepareQueueMerge({ root: temp.path, repository: 'maddevsio/i247', pr: 17, head: original, base: requestedBase, ref: 'feature', owner: 'implementer-8' }, settings);
const plans = () => fs.readdirSync(temp.path + '/.state/delivery-queue').filter(name => name.endsWith('.json'));
const gitCalls = (operation: string) => vi.mocked(execFileSync).mock.calls.filter(call => call[0] === 'git' && call[1]?.[0] === operation);
beforeEach(() => {
  vi.mocked(fs.linkSync).mockImplementation(actualFs.linkSync);
  temp = temporaryDirectory('queue-merge-'); remote = original; problem = ''; repository = 'maddevsio/i247'; draft = false; observeCount = 0;
  settings = configuration().delivery.queue;
  vi.mocked(execFileSync).mockReset().mockImplementation((command, args) => {
    if (command === 'gh') {
      observeCount++;
      const sha = problem === 'readback' && observeCount > 1 ? original : remote;
      return JSON.stringify({ number: 17, state: 'open', draft, merged: false, head: { sha, ref: 'feature', repo: { full_name: repository } } });
    }
    return gitResponse(args);
  });
});
afterEach(() => { vi.restoreAllMocks(); temp.remove(); });

it('prepares factory objects without a checkout and persists a complete bound plan before exact lease push', () => {
  expect(run()).toBe(merge);
  const plan: unknown = JSON.parse(fs.readFileSync(temp.path + '/.state/delivery-queue/' + plans()[0], 'utf8'));
  expect(plan).toEqual({ version: 1, repository: 'maddevsio/project-24-7', pr: 17, head: original, base, ref: 'feature', merge });
  expect(fs.readdirSync(temp.path + '/.state/delivery-queue')).toEqual(plans());
  expect(gitCalls('push')[0][1]).toEqual(['push', `--force-with-lease=refs/heads/feature:${original}`, `https://github.com/${repository}.git`, `${merge}:refs/heads/feature`]);
  expect(gitCalls('fetch')[0][1]).toContain('--no-write-fetch-head');
  const options = gitCalls('commit-tree')[0][2];
  expect(options).toMatchObject({ cwd: temp.path, timeout: settings.gitTimeoutMs, env: { GIT_AUTHOR_NAME: settings.commitAuthorName, GIT_AUTHOR_EMAIL: settings.commitAuthorEmail } });
  expect(gitCalls('checkout')).toEqual([]);
  expect(run()).toBe(merge); expect(gitCalls('commit-tree')).toHaveLength(1); expect(gitCalls('push')).toHaveLength(1);
});
it.each(['push', 'uncertain', 'readback'])('recovers %s using the retained candidate without duplicating preparation or a completed push', failure => {
  problem = failure; expect(run).toThrow(); expect(plans()).toHaveLength(1);
  problem = ''; expect(run()).toBe(merge);
  expect(gitCalls('merge-tree')).toHaveLength(1); expect(gitCalls('commit-tree')).toHaveLength(1);
  expect(gitCalls('push')).toHaveLength(failure === 'push' ? 2 : 1);
});
it.each(['merge-tree', 'commit-tree', 'fetch'])('refuses %s failures before publication or push', failure => {
  problem = failure;
  if (failure === 'merge-tree') expect(run).toThrow(`implementer-8: merge conflict; git fetch origin; git switch feature; git merge ${base}`);
  else expect(run).toThrow('controlled failure');
  expect(gitCalls('push')).toHaveLength(0); expect(fs.existsSync(temp.path + '/.state/delivery-queue')).toBe(false);
});
it.each(['parents', 'dirty'])('refuses a retained merge with invalid %s', failure => {
  problem = failure; expect(run).toThrow('not a proven clean base merge'); expect(gitCalls('push')).toHaveLength(0);
});
it('fails closed on a changed remote head before creation or during recovery', () => {
  remote = 'e'.repeat(40); expect(run).toThrow('head changed before merge preparation');
  remote = original; problem = 'push'; expect(run).toThrow();
  problem = ''; remote = 'e'.repeat(40); expect(run).toThrow('head changed; inspect'); expect(gitCalls('commit-tree')).toHaveLength(1);
});
it('validates same-repository open ready PR identity and retained plan contents', () => {
  repository = 'other/repository'; expect(run).toThrow(); expect(gitCalls('fetch')).toHaveLength(0);
  repository = 'maddevsio/i247'; draft = true; expect(run).toThrow();
  draft = false; problem = 'push'; expect(run).toThrow(); problem = '';
  const path = temp.path + '/.state/delivery-queue/' + plans()[0];
  fs.writeFileSync(path, JSON.stringify({ merge })); expect(run).toThrow(); expect(gitCalls('commit-tree')).toHaveLength(1);
});
it('uses an already published immutable plan after a competing creator and refuses other publication failures', () => {
  const link = actualFs.linkSync;
  vi.mocked(fs.linkSync).mockImplementation((source, target) => { link(source, target); throw Object.assign(new Error('already exists'), { code: 'EEXIST' }); });
  expect(run()).toBe(merge); expect(plans()).toHaveLength(1);
  vi.restoreAllMocks();
  settings.stateDirectory = '.state/failure';
  vi.mocked(fs.linkSync).mockImplementation(() => { throw Object.assign(new Error('not writable'), { code: 'EACCES' }); });
  remote = original; expect(run).toThrow('not writable');
  expect(fs.readdirSync(temp.path + '/.state/failure')).toEqual([]);
});
it('refuses a published plan whose identity changed before readback', () => {
  vi.mocked(fs.linkSync).mockImplementation((source, target) => {
    actualFs.linkSync(source, target);
    fs.writeFileSync(target, JSON.stringify({ version: 1, repository, pr: 17, head: original, base, ref: 'different', merge }));
  });
  expect(run).toThrow('retained merge plan identity changed');
  expect(gitCalls('push')).toHaveLength(0);
});

it('rejects malformed tree output without publishing a plan or pushing', () => {
  const transport = vi.mocked(execFileSync).getMockImplementation()!;
  vi.mocked(execFileSync).mockImplementation((command, args, options) => args?.[0] === 'merge-tree' ? 'invalid-tree' : transport(command, args, options));
  expect(run).toThrow();
  expect(fs.existsSync(temp.path + '/.state/delivery-queue')).toBe(false);
  expect(gitCalls('push')).toHaveLength(0);
});

it('reuses the persisted original base and merge after an interrupted push while main advances', () => {
  problem = 'push'; expect(() => run()).toThrow();
  problem = '';
  expect(run('e'.repeat(40))).toBe(merge);
  expect(plans()).toHaveLength(1);
  expect(gitCalls('commit-tree')).toHaveLength(1);
  expect(gitCalls('push').map(call => call[1]?.at(-1))).toEqual([`${merge}:refs/heads/feature`, `${merge}:refs/heads/feature`]);
});

it('discovers retained plans by identity despite base-keyed filenames and unrelated directory entries', () => {
  problem = 'push'; expect(() => run()).toThrow(); problem = '';
  const directory = temp.path + '/.state/delivery-queue/';
  const originalPath = directory + plans()[0];
  const legacyPath = directory + 'legacy.json';
  fs.renameSync(originalPath, legacyPath);
  fs.writeFileSync(directory + '001-unrelated.json', JSON.stringify({ repository: 'another/project' }));
  fs.writeFileSync(directory + '000-notes.txt', 'not a plan');
  expect(run('e'.repeat(40))).toBe(merge);
  expect(gitCalls('commit-tree')).toHaveLength(1);
});

function gitResponse(args: Parameters<typeof execFileSync>[1]) {
  const op = args?.[0];
  if (problem === op) throw Object.assign(new Error('controlled failure'), { status: op === 'merge-tree' ? 1 : 2 });
  if (op === 'merge-tree') return tree;
  if (op === 'commit-tree') return merge;
  if (op === 'show') {
    if (args?.includes('--remerge-diff')) return problem === 'dirty' ? 'resolution' : '';
    return problem === 'parents' ? base : `${original} ${base}`;
  }
  if (op === 'push') {
    const persisted = plans().map(name => {
      const contents = fs.readFileSync(temp.path + '/.state/delivery-queue/' + name, 'utf8');
      return persistedPlan.safeParse(JSON.parse(contents)).data;
    }).find(plan => plan?.pr === 17);
    expect(persisted).toMatchObject({ merge });
    remote = merge;
    if (problem === 'uncertain') throw new Error('Push outcome unknown');
  }
  return '';
}

it('reuses an old-slug immutable plan after cutover without creating another candidate', () => {
  repository = 'maddevsio/project-24-7';
  const candidate = { root: temp.path, repository, pr: 17, head: original, base, ref: 'feature', owner: 'implementer-8' };
  expect(prepareQueueMerge(candidate, settings)).toBe(merge);
  const saved = plans()[0];
  repository = 'maddevsio/i247';
  expect(run()).toBe(merge);
  expect(plans()).toEqual([saved]);
  expect(gitCalls('commit-tree')).toHaveLength(1);
  expect(gitCalls('push')).toHaveLength(1);
});
