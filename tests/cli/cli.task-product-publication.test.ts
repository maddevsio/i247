import { assign, checked, configured, data, decide, review, run, verbState } from '../fixtures/task-verb-fixture.js';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { expect, it } from 'vitest';
import { runCli } from '../../src/cli/cli.js';
import { recordGithubDecision } from '../../src/github/github-update.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';



it('publishes product decisions through the CLI with JSON receipts and recovers uncertain comment writes', () => {
  configured(); assign(); review(); verbState.comments = []; assign('acceptor');
  const directory = temporaryDirectory('product-decision-');
  const notes = path.join(directory.path, 'notes.md');
  const config = path.join(directory.path, 'config.json');
  fs.writeFileSync(notes, checked); fs.writeFileSync(config, JSON.stringify(verbState.f.config));
  const argv = ['--config', config, '--project', 'example', '--role', 'acceptor', '--session', 'acceptor', '--issue', '8', '--pr', '17', '--verdict', 'accept', '--notes', notes, '--format', 'json', 'decide'];
  verbState.uncertain = 'comment';
  expect(() => runCli(argv, () => {})).toThrow('uncertain');
  verbState.uncertain = '';
  const output: string[] = []; runCli(argv, value => output.push(value));
  expect(JSON.parse(output[0])).toMatchObject({ command: 'decide', requestId: verbState.f.state().decisions.at(-1)!.id });
  expect(verbState.comments).toHaveLength(1);
  directory.remove();
});



it('rejects product scope without its configured criterion and never accepts caller-supplied revision or purpose', () => {
  configured(); assign(); review(); verbState.comments = []; assign('acceptor');
  const state = verbState.f.state(); state.decisionAssignments.find(a => a.role === 'acceptor')!.scope = ['SCOPE']; verbState.f.setState(state);
  expect(() => decide()).toThrow('no current-cycle acceptance criterion');
  expect(verbState.comments).toHaveLength(0);
  for (const extra of [{ sha: data.previousSha }, { purpose: 'review' }]) expect(() => run('decide', { pr: 17, verdict: 'accept', notes: checked, ...extra }, data.actors.acceptor)).toThrow();
});



it('keeps the compatibility decision interface from impersonating reserved human decisions', () => {
  const settings = configured(); assign(); review(); verbState.comments = []; assign('acceptor');
  settings.decisions!.acceptance.kind = 'human';
  const state = verbState.f.state();
  expect(() => recordGithubDecision(verbState.f.config, data.actors.acceptor, {
    projectId: 'example', issue: 8, action: 'record', requestId: 'human-attempt', expectedVersion: state.version,
    assignmentId: state.decisionAssignments.find(a => a.role === 'acceptor')!.id, purpose: 'acceptance', pr: 17, sha: data.candidateSha, workCycle: 1,
    scope: ['ACCEPTANCE'], verdict: 'passed', evidence: [verbState.f.pull.html_url], reason: checked,
  })).toThrow('reserved');
  expect(verbState.f.state().decisions).toHaveLength(1);
});