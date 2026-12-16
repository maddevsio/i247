import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { CheckOutput } from '../../tools/test-progress/check-output.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';

const temporary = temporaryDirectory('progress-');
const env = { RUNNER_TEMP: temporary.path, TEST_PROGRESS_SUMMARY: join(temporary.path, 'summary'), GH_TOKEN: 'secret',
  GITHUB_REPOSITORY: 'owner/repo', GITHUB_RUN_ID: '42', GITHUB_RUN_ATTEMPT: '2', GITHUB_JOB: 'check' };
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

it('throttles check output, retains durations immediately, and summarizes final counts', async () => {
  vi.useFakeTimers(); vi.setSystemTime(0);
  const request = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({ jobs: [{ name: 'check', check_run_url: 'https://api.github.com/repos/owner/repo/check-runs/99' }] })));
  const output = new CheckOutput(env, request);
  await output.publish('files 0/1', [], false);
  request.mockResolvedValue(new Response('{}'));
  await output.publish('files 1/1', [], false);
  expect(request).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(15000);
  await output.publish('files 1/1', [], false);
  expect(request).toHaveBeenLastCalledWith('https://api.github.com/repos/owner/repo/check-runs/99', expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ output: { title: 'files 1/1', summary: 'files 1/1' } }) }));
  expect(output.publish('files 1/1', [{ file: 'a', duration_ms: 10 }], true)).toBeUndefined();
  expect(JSON.parse(readFileSync(join(temporary.path, 'test-progress.json'), 'utf8'))).toEqual({ line: 'files 1/1', files: [{ file: 'a', duration_ms: 10 }], final: true });
  expect(readFileSync(env.TEST_PROGRESS_SUMMARY, 'utf8')).toContain('files 1/1');
  await vi.advanceTimersByTimeAsync(15000);
  await output.publish('late', [], false);
  expect(request).toHaveBeenCalledTimes(3);
});

it.each(['http', 'missing', 'network'])('retains local evidence on %s failure without failing tests', async failure => {
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  const request = vi.fn<typeof fetch>();
  if (failure === 'network') request.mockRejectedValue(new Error('network'));
  else request.mockResolvedValue(new Response(JSON.stringify({ jobs: [{ name: 'other' }] }), { status: failure === 'http' ? 403 : 200 }));
  vi.stubGlobal('fetch', request);
  const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  await new CheckOutput().publish('files 0/1', [], false);
  expect(stderr).toHaveBeenCalledWith(expect.stringContaining('local progress retained'));
  expect(stderr.mock.calls.flat().join('')).not.toContain('secret');
});


it('aborts stalled discovery on completion and never starts a subsequent PATCH', async () => {
  let resolveDiscovery!: (value: Response) => void;
  const request = vi.fn<typeof fetch>().mockImplementation(() => new Promise(resolve => { resolveDiscovery = resolve; }));
  vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  const output = new CheckOutput(env, request);
  const pending = output.publish('files 0/1', [], false);
  await Promise.resolve();
  const signal = request.mock.calls[0][1]!.signal!;
  expect(signal.aborted).toBe(false);
  expect(output.publish('files 0/1 · interrupted · running: hung.ts', [], true)).toBeUndefined();
  expect(signal.aborted).toBe(true);
  expect(readFileSync(env.TEST_PROGRESS_SUMMARY, 'utf8')).toContain('running: hung.ts');
  resolveDiscovery(new Response(JSON.stringify({ jobs: [{ name: 'check', check_run_url: 'https://api.github.com/repos/owner/repo/check-runs/99' }] })));
  await pending;
  expect(request).toHaveBeenCalledTimes(1);
});
