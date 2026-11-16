import { afterEach, expect, it, vi } from 'vitest';
import { githubFixture } from '../fixtures/github-fixture.js';
import { readinessForIssue } from '../../src/pr/pr-observation.js';
import * as recordOwner from '../../src/delivery/github-delivery-record.js';
vi.mock('node:child_process', () => ({ execFileSync: vi.fn(), spawnSync: vi.fn() }));
afterEach(() => vi.restoreAllMocks());
it('refuses unmanaged evidence and leaves no-op state untouched', () => {
  const f = githubFixture();
  const settings = readinessForIssue(f.config.projects.example.githubReadiness!, 8);
  const update = vi.fn(() => false);
  expect(() => recordOwner.writeDeliveryState(settings, 'Human issue only', update)).toThrow('managed issue metadata');
  expect(update).not.toHaveBeenCalled();
  const body = f.issues.get(8)!.body;
  recordOwner.writeDeliveryState(settings, body, update);
  expect(f.issues.get(8)!.body).toBe(body);
  expect(f.calls.some(call => call.patch)).toBe(false);
});

it('refuses evidence rewrites from a newer metadata schema before any write', () => {
  const f = githubFixture();
  const settings = readinessForIssue(f.config.projects.example.githubReadiness!, 8);
  const issue = f.issues.get(8)!;
  issue.body = issue.body.replace(/"schemaVersion":\s*1/, '"schemaVersion": 2');
  const body = f.issues.get(8)!.body;
  expect(() => recordOwner.writeDeliveryState(settings, body, state => {
    state.delivery = { pr: 17, sha: f.pull.head.sha, at: state.updatedAt };
    return true;
  })).toThrow('metadata written by a newer factory');
  expect(f.calls.some(call => call.patch)).toBe(false);
});
