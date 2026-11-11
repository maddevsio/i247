import { createHash } from 'node:crypto';
import { canonicalState } from './github-fixture.js';
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { temporaryDirectory } from './temp-directory.js';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('../src/cli.js', () => ({ runCli: vi.fn() }));
afterEach(() => { process.exitCode = undefined; vi.restoreAllMocks(); });

it('prints expected refusals on one stderr line with exit 2 and preserves unexpected failures', async () => {
  for (const expected of [true, false]) {
    vi.resetModules();
    const { VerbRefusal } = await import('../src/verb-refusal.js');
    const { runCli } = await import('../src/cli.js');
    const error = expected ? new VerbRefusal('Delivery blocked:\nMissing result\r\nReview required') : new Error('Transport failed');
    vi.mocked(runCli).mockImplementation(() => { throw error; });
    const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const stdout = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    if (expected) {
      await import('../src/main.js');
      expect(stderr.mock.calls).toEqual([['Refused: Delivery blocked: Missing result Review required\n']]);
      expect(process.exitCode).toBe(2);
    } else {
      await expect(import('../src/main.js')).rejects.toBe(error);
      expect(stderr).not.toHaveBeenCalled();
      expect(process.exitCode).toBeUndefined();
    }
    expect(stdout).not.toHaveBeenCalled();
    process.exitCode = undefined;
    vi.restoreAllMocks();
  }
});

it.each(['review', 'decide'])('reports oversized %s notes through the real entry point without GitHub access', command => {
  const directory = temporaryDirectory('oversize-notes-');
  const notes = join(directory.path, 'notes.md');
  writeFileSync(notes, 'x'.repeat(16001));
  const result = spawnSync(process.execPath, ['--import', 'tsx', 'src/main.ts', '--config', 'examples/factory.yaml', '--project', 'sample', '--role', 'reviewer', '--session', 'test', '--issue', '8', '--pr', '17', '--verdict', 'approve', '--notes', notes, command], { cwd: process.cwd(), env: { PATH: '' }, encoding: 'utf8', timeout: 30000 });
  expect(result.status).toBe(2);
  expect(result.stdout).toBe('');
  expect(result.stderr).toBe('Refused: NOTES limit is 16000 characters; actual length 16001\n');
  directory.remove();
}, 35000);

it.each(['read', 'write'])('reports the metadata %s byte cap with exit 2 on one stderr line', async mode => {
  vi.resetModules();
  const { readBodyState, replaceBodyState, metadataStart, metadataEnd } = await import('../src/github-body.js');
  const { runCli } = await import('../src/cli.js');
  const large = 'x'.repeat(65537);
  const state = canonicalState();
  state.requirements = { algorithm: 'sha256', hash: createHash('sha256').update(large).digest('hex'), snapshot: large };
  vi.mocked(runCli).mockImplementation(() => {
    if (mode === 'read') readBodyState(`${metadataStart}\n${large}\n${metadataEnd}`, state.issue);
    else replaceBodyState('', state);
  });
  const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  await import('../src/main.js');
  expect(stderr.mock.calls).toEqual([['Refused: Production metadata exceeds 65536-byte cap\n']]);
  expect(process.exitCode).toBe(2);
});

it.each(['task-assign', 'task-start', 'task-result', 'review', 'decide', 'task-release', 'task-ready', 'deliver'])('refuses unsupported %s schema help with exit 2 instead of a stack trace', command => {
  const result = spawnSync(process.execPath, ['--import', 'tsx', 'src/main.ts', '--config', 'examples/factory.yaml', '--project', 'sample', '--role', 'implementer', 'command-help', command], { env: { PATH: '' }, encoding: 'utf8', timeout: 30000 });
  expect(result.status).toBe(2);
  expect(result.stderr).toBe('Refused: Input schema help supports task-update and task-decision; use make help for verb parameters\n');
  expect(result.stdout).toBe('');
}, 35000);
