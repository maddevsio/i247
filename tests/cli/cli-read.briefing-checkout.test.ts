import { githubCliState } from '../fixtures/github-cli-fixture.js';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import * as checkouts from '../../src/task/task-checkout.js';
import { runCli } from '../../src/cli/cli.js';
import { showBriefing } from '../../src/cli/cli-read.js';
import { cliInput } from '../../src/cli/cli-input.js';

it('uses only the active assignment binding, keeping unavailable or cleaning checkouts neutral', () => {
  const { f, dir } = githubCliState;
  const lookup = vi.spyOn(checkouts, 'taskCheckout');
  const args = ['briefing', '--config', join(dir, 'config.yaml'), '--project', 'example', '--role', 'implementer', '--issue', '8', '--format', 'json'];
  let output = '';
  const read = () => {
    runCli(args, text => { output = text; });
    return JSON.parse(output).validation.checkout;
  };
  const neutral = 'Run from your worktree; never edit the primary checkout.';
  lookup.mockImplementation(() => { throw new Error('binding unavailable'); });
  expect(read()).toBe(neutral);
  for (const record of [null, { path: '/workers/656', plan: { done: false } }, { path: '/workers/656', plan: null }]) {
    lookup.mockReturnValue({ record } as ReturnType<typeof checkouts.taskCheckout>);
    expect(read()).toBe(record && !record.plan ? 'Your bound worktree is /workers/656; never edit the primary checkout.' : neutral);
  }
  expect(lookup).toHaveBeenLastCalledWith({ repository: f.config.githubReadiness!.repository, issue: 8, assignmentId: f.state().assignment!.id, role: 'implementer', sessionId: f.state().assignment!.sessionId });
  lookup.mockRestore();
});

it('refuses an unconfigured briefing at its owning boundary', () => {
  expect(() => showBriefing(cliInput(['briefing', '--role', 'implementer', '--project', 'example'], vi.fn()))).toThrow('briefing requires --config PATH --role ROLE --project PROJECT');
});
