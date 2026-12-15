import { mergeGithubDelivery } from '../../src/delivery/github-delivery-refusal.js';
import * as githubProcess from '../../src/github/process.js';
import { readinessForIssue } from '../../src/pr/observation.js';
import { configuration } from '../fixtures/fixture.js';
import { afterEach, expect, it, vi } from 'vitest';
import * as child from 'node:child_process';

vi.mock('node:child_process', () => ({ spawnSync: vi.fn() }));
afterEach(() => vi.restoreAllMocks());

it('merges the guarded GitHub head without pulling or updating the local checkout', () => {
  const settings = readinessForIssue(configuration().githubReadiness!, 8);
  settings.testFixture = false;
  const head = 'a'.repeat(40);
  const merge = vi.spyOn(githubProcess, 'githubExec').mockReturnValue('');
  mergeGithubDelivery(settings, 17, head);
  expect(merge).toHaveBeenCalledExactlyOnceWith('gh', [
    'pr', 'merge', '17', '--repo', settings.repository, '--squash', '--match-head-commit', head,
  ], expect.objectContaining({ timeout: 30000 }));
  expect(child.spawnSync).not.toHaveBeenCalled();
});
