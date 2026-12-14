import { mergeGithubDelivery } from '../../src/delivery/github-delivery-refusal.js';
import * as githubProcess from '../../src/github/process.js';
import { readinessForIssue } from '../../src/pr/observation.js';
import { configuration } from '../fixtures/fixture.js';
import { afterEach, expect, it, vi } from 'vitest';
import * as child from 'node:child_process';
import * as fs from 'node:fs';
import { fastForwardPrimary, requireReleasedWriter, trustedLauncher } from '../../src/task/writer-release.js';

vi.mock('node:child_process', () => ({ spawnSync: vi.fn() }));
vi.mock('node:fs', { spy: true });
afterEach(() => vi.restoreAllMocks());

function primary() {
  const state = { head: 'old', remote: 'new', branch: 'main', dirty: '', ancestor: true, common: '.git', failPull: false };
  vi.mocked(fs.existsSync).mockReturnValue(false);
  const spawn = vi.mocked(child.spawnSync).mockImplementation((command, args) => {
    const call = (args as string[]).join(' ');
    let stdout = '';
    let status = 0;
    if (command === 'gh') stdout = JSON.stringify({ default_branch: 'main' });
    else if (call === 'rev-parse HEAD') stdout = state.head;
    else if (call === 'rev-parse origin/main') stdout = state.remote;
    else if (call === 'rev-parse --git-common-dir') stdout = state.common;
    else if (call.startsWith('status')) stdout = state.dirty;
    else if (call.startsWith('symbolic-ref')) stdout = state.branch;
    else if (call.startsWith('merge-base')) status = state.ancestor ? 0 : 1;
    else if (call === 'pull --ff-only origin main') {
      status = state.failPull ? 1 : 0;
      if (!status) state.head = state.remote;
    } else throw new Error(`Unexpected command ${call}`);
    return { stdout, status } as ReturnType<typeof child.spawnSync>;
  });
  const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  return { state, spawn, stderr, check: () => requireReleasedWriter(false, 'i247.yaml') };
}

it('fast-forwards the primary immediately after merge and a racing writer waits for it', () => {
  const f = primary();
  const settings = readinessForIssue(configuration().githubReadiness!, 8);
  settings.testFixture = false;
  const merge = vi.spyOn(githubProcess, 'githubExec').mockImplementation(() => {
    expect(f.state.head).toBe('old');
    return '';
  });
  const wait = vi.spyOn(Atomics, 'wait').mockImplementation(() => {
    mergeGithubDelivery(settings, 17, 'a'.repeat(40), 'main');
    return 'ok';
  });
  f.check();
  expect(merge).toHaveBeenCalledTimes(1);
  expect(f.state.head).toBe('new');
  expect(wait).toHaveBeenCalledTimes(1);
  expect(f.stderr).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('waiting up to 60s'));
  expect(f.spawn).toHaveBeenCalledWith('git', ['pull', '--ff-only', 'origin', 'main'], expect.objectContaining({ cwd: process.cwd(), timeout: 30000 }));
});

it('bounds waiting at 60 seconds and prints only one progress line', () => {
  const f = primary();
  let time = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => time);
  vi.spyOn(Atomics, 'wait').mockImplementation(() => { time += 1000; return 'timed-out'; });
  expect(f.check).toThrow('Live writes require');
  expect(time).toBe(60000);
  expect(f.stderr).toHaveBeenCalledTimes(1);
});

it.each(['dirty', 'branch', 'common', 'diverged'])('refuses an unsafe %s primary without waiting or pulling', kind => {
  const f = primary();
  if (kind === 'dirty') f.state.dirty = ' M changed';
  if (kind === 'branch') f.state.branch = 'feature';
  if (kind === 'common') f.state.common = '/another/.git';
  if (kind === 'diverged') f.state.ancestor = false;
  const wait = vi.spyOn(Atomics, 'wait');
  expect(f.check).toThrow('Live writes require');
  expect(wait).not.toHaveBeenCalled();
  if (!(kind === 'dirty' || kind === 'branch')) {
    return;
  }

  fastForwardPrimary(false);
  expect(f.stderr).toHaveBeenCalledWith(expect.stringContaining('fast-forward failed'));
  expect(f.spawn.mock.calls.some(call => call[1]?.[0] === 'pull')).toBe(false);
});

it.each(['dirty', 'diverged'])('refuses when the primary becomes %s while waiting', kind => {
  const f = primary();
  vi.spyOn(Atomics, 'wait').mockImplementation(() => {
    if (kind === 'dirty') f.state.dirty = ' M changed';
    else f.state.ancestor = false;
    return 'ok';
  });
  expect(f.check).toThrow('Live writes require');
});

it('reports a failed pull without undoing the remote delivery and skips fixtures', () => {
  const f = primary();
  fastForwardPrimary(true);
  expect(f.spawn).not.toHaveBeenCalled();
  f.state.failPull = true;
  fastForwardPrimary(false);
  expect(f.state.head).toBe('old');
  expect(f.stderr).toHaveBeenCalledWith(expect.stringContaining('fast-forward failed'));
});


it('does not wait while selecting an unreleased primary launcher', () => {
  const f = primary();
  vi.mocked(fs.existsSync).mockImplementation(path => String(path).endsWith('bin/i247'));
  vi.spyOn(fs, 'realpathSync').mockReturnValue(`${process.cwd()}/bin/i247`);
  const wait = vi.spyOn(Atomics, 'wait');
  expect(trustedLauncher()).toBe(`${process.cwd()}/bin/i247`);
  expect(wait).not.toHaveBeenCalled();
  expect(f.stderr).not.toHaveBeenCalled();
});

it('locates the shared primary from a worker checkout', () => {
  const f = primary();
  f.state.common = '/primary/.git';
  fastForwardPrimary(false);
  expect(f.spawn).toHaveBeenCalledWith('git', ['pull', '--ff-only', 'origin', 'main'], expect.objectContaining({ cwd: '/primary' }));
  expect(f.state.head).toBe('new');
});


it('leaves installed runtime releases unchanged', () => {
  const f = primary();
  vi.mocked(fs.existsSync).mockReturnValue(true);
  fastForwardPrimary(false);
  expect(f.spawn).not.toHaveBeenCalled();
  expect(f.stderr).not.toHaveBeenCalled();
});

it('leaves the default-branch checkout at its current revision after dev delivery', () => {
  const f = primary();
  fastForwardPrimary(false, 'dev');
  expect(f.state.head).toBe('old');
  expect(f.spawn.mock.calls.some(call => call[1]?.[0] === 'pull')).toBe(false);
  expect(f.stderr).not.toHaveBeenCalled();
});
