import { actors, updateState } from '../fixtures/github-update-fixture.js';
import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import * as cli from '../../src/cli/cli.js';
import * as mutation from '../../src/github/github-update.js';
import * as projection from '../../src/task/task-status.js';
import { checkpointRequest } from '../fixtures/github-fixture.js';


it('refuses the retired CLI selector before config or GitHub access, including Make environment input', () => {
  expect(() => cli.runCli(['briefing', '--project', 'sample'], () => {})).toThrow('--project sample was renamed; use --project i247');
  expect(() => cli.runCli(['task-result', '--project', 'sample'], () => {})).toThrow('use --project i247');
  for (const selector of ['--role', '--target-role']) {
    expect(() => cli.runCli(['briefing', selector, 'root'], () => {})).toThrow('Role root was renamed; use supervisor');
  }
  expect(updateState.f.calls).toHaveLength(0);
});

it.each([false, true])('reads pre-rename metadata and resumes an old receipt (interrupted initial write: %s)', pending => {
  const f = updateState.f;
  f.config.projects = { i247: f.config.projects.example };
  const input = { ...checkpointRequest(f.state(), 'before-rename'), projectId: 'i247' };
  let fail = pending;
  f.hook((endpoint, patch) => { if (fail && patch && endpoint.endsWith('/issues/8')) throw new Error('Interrupted write'); });
  if (pending) expect(() => mutation.updateGithubTask(f.config, actors.implementer, input)).toThrow('Canonical write failed or uncertain');
  fail = false;
  mutation.updateGithubTask(f.config, actors.implementer, input);
  expect(mutation.updateGithubTask(f.config, actors.implementer, input)).toMatchObject({ changed: false });
  const state = f.state();
  const receipt = state.requests.find(r => r.id === input.requestId)!;
  const legacy = { ...JSON.parse(receipt.operation!), projectId: 'sample' };
  receipt.operation = JSON.stringify(legacy);
  receipt.digest = createHash('sha256').update(JSON.stringify({ actor: actors.implementer, input: legacy })).digest('hex');
  f.setState(state);
  const settings = f.config.projects.i247.githubReadiness!;
  expect(projection.projectTaskStatus(settings, 8).owner).toBe('worker');
  const retry = { projectId: 'i247', issue: 8, requestId: input.requestId, action: 'retry' };
  expect(mutation.updateGithubTask(f.config, actors.implementer, retry)).toMatchObject({ changed: false });
  expect(() => mutation.updateGithubTask(f.config, actors.coordinator, retry)).toThrow('different actor or payload');
  expect(() => mutation.updateGithubTask(f.config, actors.implementer, { ...input, progress: 'Altered' })).toThrow('different actor or payload');
  const afterInput = { ...input, requestId: 'after-rename', expectedVersion: f.state().version };
  mutation.updateGithubTask(f.config, actors.implementer, afterInput);
  expect(JSON.parse(f.state().requests.find(r => r.id === 'after-rename')!.operation!).projectId).toBe('i247');
  const oldReceipt = f.state();
  delete oldReceipt.requests.find(r => r.id === 'after-rename')!.operation;
  f.setState(oldReceipt);
  expect(mutation.updateGithubTask(f.config, actors.implementer, afterInput)).toMatchObject({ changed: true });
  f.config.projects.example = f.config.projects.i247;
  expect(() => mutation.updateGithubTask(f.config, actors.implementer, { ...retry, projectId: 'example' })).toThrow('Project has no GitHub BODY contract');
});
