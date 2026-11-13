import { job, observe, reply, run } from '../fixtures/ci-fixture.js';
import { expect, it, vi } from 'vitest';
import { ciNext } from '../../src/ci/ci.js';
import { runCli } from '../../src/cli/cli.js';
import { scopedConfigFile, candidateSha as head } from '../fixtures/fixture.js';

const fixtureFile = scopedConfigFile();


it.each(['queued', 'in_progress', 'waiting'])('keeps required %s jobs pending', status => {
  expect(observe({ status, conclusion: null }, [{ ...job, status, conclusion: null }]).status).toBe('pending');
});


it('waits for job terminal state including post-actions', () => {
  expect(observe({}, [{ ...job, status: 'in_progress', completed_at: null }]).status).toBe('pending');
});


it('keeps cancelled, failing, skipped and malformed completion distinct from success', () => {
  expect(observe({ conclusion: 'cancelled' }).status).toBe('success');
  expect(observe({}, [{ ...job, conclusion: 'cancelled' }]).status).toBe('cancelled');
  expect(observe({ conclusion: 'failure' }).status).toBe('success');
  for (const conclusion of ['failure', 'skipped', 'neutral', null]) {
    expect(observe({}, [{ ...job, conclusion }]).status).toBe('failure');
  }
  expect(observe({}, [{ ...job, completed_at: null }]).status).toBe('failure');
  expect(observe({}, [job, { ...job, id: 101, name: 'extra', conclusion: 'failure' }]).status).toBe('success');
});



it('reports native run and job timeouts using existing failure and exact-run retry guidance', () => {
for (const result of [observe({ conclusion: 'timed_out' }, [{ ...job, conclusion: 'timed_out' }]), observe({}, [{ ...job, conclusion: 'timed_out' }])]) {
  expect(result).toMatchObject({ status: 'failure', reason: 'timed_out' });
  expect(ciNext(result, 'feature', '4')).toMatchObject({ state: 'manual-retry', command: `i247 ci-dispatch --project 'example' --pr '4' --sha '${head}' --ref 'feature'` });
}
const write = vi.fn();
for (const format of ['json', 'text']) {
  reply({ head: { sha: head }, merge_commit_sha: null, state: 'open' }, { ...run, conclusion: 'timed_out' }, { total_count: 1, jobs: [{ ...job, conclusion: 'timed_out' }] }, { head: { sha: head }, base: { ref: 'main' }, mergeable: true }, { behind_by: 0 });
  runCli(['--format', format, '--config', fixtureFile.path, '--project', 'example', 'ci-status', '--sha', head, '--run', '42', '--pr', '4', '--ref', 'feature'], write);
  expect(write.mock.calls.at(-1)![0]).toContain('timed_out');
  expect(write.mock.calls.at(-1)![0]).toContain('i247 ci-dispatch');
}
});
