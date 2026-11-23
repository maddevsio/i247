import { useGithubCliFixture } from '../fixtures/github-cli-fixture.js';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import * as checkouts from '../../src/task/task-checkout.js';
import { showBriefing } from '../../src/cli/cli-read.js';
import { cliInput } from '../../src/cli/cli-input.js';
import { runSynchronousCli } from '../fixtures/input/synchronous-cli.js';

const { githubCliState } = useGithubCliFixture();

it('uses only the active assignment binding, keeping unavailable or cleaning checkouts neutral', () => {
  const { f, dir } = githubCliState;
  const lookup = vi.spyOn(checkouts, 'taskCheckout');
  const args = ['briefing', '--config', join(dir, 'config.yaml'), '--role', 'implementer', '--issue', '8', '--format', 'json'];
  let output = '';
  const read = () => {
    runSynchronousCli(args, text => { output = text; });
    const result: unknown = JSON.parse(output);
    return result;
  };
  const neutral = 'Run from your worktree; never edit the primary checkout.';
  lookup.mockImplementation(() => { throw new Error('binding unavailable'); });
  expect(read()).toHaveProperty('validation.checkout', neutral);
  for (const record of [null, { path: '/workers/656', plan: { done: false } }, { path: '/workers/656', plan: null }]) {
    lookup.mockReturnValue({ record } as ReturnType<typeof checkouts.taskCheckout>);
    expect(read()).toHaveProperty('validation.checkout', record && !record.plan ? 'Your bound worktree is /workers/656; never edit the primary checkout.' : neutral);
  }
  expect(lookup).toHaveBeenLastCalledWith({ repository: f.config.githubReadiness!.repository, issue: 8, assignmentId: f.state().assignment!.id, role: 'implementer', sessionId: f.state().assignment!.sessionId });
  lookup.mockRestore();
});

it('refuses an unconfigured briefing at its owning boundary', () => {
  expect(() => showBriefing(cliInput(['briefing', '--role', 'implementer'], vi.fn()))).toThrow('briefing requires --config PATH --role ROLE');
});
