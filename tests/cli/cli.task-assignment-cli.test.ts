import { assign, configured, data, review, verbState } from '../fixtures/task-verb-fixture.js';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { expect, it, vi } from 'vitest';
import { runCli } from '../../src/cli/cli.js';
import { bindTaskCheckout } from '../../src/task/task-checkout.js';
import { VerbRefusal } from '../../src/cli/verb-refusal.js';
import { literalText } from '../fixtures/literal-text.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';



it('returns JSON only after the current-head review permits acceptor assignment', () => {
  configured();
  const directory = temporaryDirectory('ordered-assignment-');
  const config = path.join(directory.path, 'config.json');
  fs.writeFileSync(config, JSON.stringify(verbState.f.config));
  const argv = ['--config', config, '--project', 'example', '--role', 'coordinator', '--session', data.actors.coordinator.sessionId,
    '--issue', '8', '--target-role', 'acceptor', '--target-session', 'acceptor', '--format', 'json', 'task-assign'];
  const output: string[] = [];
  let refusal: unknown;
  try { runCli(argv, value => output.push(value)); } catch (error) { refusal = error; }
  expect(refusal).toBeInstanceOf(VerbRefusal);
  expect((refusal as Error).message).toMatch(/^Earlier decision review must be published and passed for [a-f0-9]{40}$/);
  expect(output).toEqual([]);
  assign(); review();
  runCli(argv, value => output.push(value));
  expect(JSON.parse(output[0])).toMatchObject({ command: 'task-assign', alias: 'acceptor-8' });
  directory.remove();
});



it('publishes literal flag summaries and file notes through the owning CLI', () => {
  const temp = temporaryDirectory('literal-verbs-');
  try {
    const config = path.join(temp.path, 'config.json');
    const notes = path.join(temp.path, 'notes.md');
    fs.writeFileSync(config, JSON.stringify(verbState.f.config));
    const checked = `## Checked\n${literalText}`;
    fs.writeFileSync(notes, checked);
    const argv = ['--config', config, '--project', 'example', '--issue', '8', '--pr', '17', '--checkout', '/worker/selected'];
    vi.stubEnv('SUMMARY', literalText);
    runCli([...argv, '--role', 'implementer', '--session', data.actors.implementer.sessionId, '--summary', literalText, 'task-result'], () => {});
    expect(verbState.f.state().progress!.reason).toBe(literalText);
    assign();
    runCli([...argv, '--role', 'reviewer', '--session', data.actors.reviewer.sessionId, '--verdict', 'approve', '--notes', notes, 'review'], () => {});
    expect(verbState.comments.at(-1)!.body).toContain(checked);
    expect(vi.mocked(bindTaskCheckout).mock.lastCall?.slice(-2)).toEqual(['/worker/selected', data.candidateSha]);
    assign('acceptor', data.actors.acceptor.sessionId);
    runCli([...argv, '--role', 'acceptor', '--session', data.actors.acceptor.sessionId, '--verdict', 'accept', '--notes', notes, 'decide'], () => {});
    expect(verbState.comments.at(-1)!.body).toContain(checked);
    expect(vi.mocked(bindTaskCheckout).mock.lastCall?.slice(-2)).toEqual(['/worker/selected', data.candidateSha]);
  } finally { vi.unstubAllEnvs(); temp.remove(); }
});