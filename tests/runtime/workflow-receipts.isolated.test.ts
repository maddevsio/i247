import { expect, it, vi } from 'vitest';
import { cliCommand } from '../../src/runtime/cli-command.js';
import { readTaskAgentReceipt, verifyAcceptanceRetryAgent, verifyActiveTaskRun, verifyManagementAgentReceipt, verifyRejectedAcceptance, verifyTaskAgentReceipt, verifyTerminalManagementRun } from '../../src/runtime/workflow-receipts.js';

vi.mock('../../src/runtime/cli-command.js', () => ({ cliCommand: vi.fn() }));

const owner = { threadId: 'worker', environment: 'environment' };
const briefing = { kind: 'agent', status: 'completed', threadId: 'worker', environmentId: null };
const parent = { run: { runId: 'parent', workflow: 'i247-management', parentRunId: null }, steps: [{
  name: 'run-assigned-task/start', kind: 'step', status: 'completed', result: 'child', threadId: null, environmentId: null,
}, { ...briefing, name: 'coordinator-briefing', result: { briefingRead: true } },
{ ...briefing, name: 'coordinator-assignment', result: { issue: 878 } }] };
const child = { run: { runId: 'child', workflow: 'i247-task', parentRunId: 'parent' }, steps: [{
  ...briefing, name: 'open-implementer', result: { briefingRead: true },
}, { ...briefing, name: 'implementation', result: 'candidate' },
{ ...briefing, name: 'not-read', result: { briefingRead: false } }] };

function installT3Observations(observations: unknown) {
  vi.mocked(cliCommand).mockReturnValue([process.execPath, '-e',
    'const data = JSON.parse(process.argv[1]); console.log(JSON.stringify(data[process.argv.at(-1)]));',
    JSON.stringify(observations)]);
}

it('follows the confirmed child workflow and verifies the completed agent receipt', async () => {
  installT3Observations({ parent, child });
  await expect(verifyTaskAgentReceipt('parent', 'open-implementer', owner)).resolves.toEqual({ briefingRead: true });
  await expect(readTaskAgentReceipt('parent', 'open-implementer', owner)).resolves.toEqual({ runId: 'child', result: { briefingRead: true } });
  await expect(verifyTaskAgentReceipt('parent', 'implementation', owner, 'open-implementer')).resolves.toBe('candidate');
  await expect(verifyTaskAgentReceipt('parent', 'implementation', owner, 'not-read')).rejects.toThrow('did not confirm reading');
  await expect(verifyManagementAgentReceipt('parent', 'coordinator-assignment', owner, 'coordinator-briefing')).resolves.toEqual({ issue: 878 });
  await expect(verifyTaskAgentReceipt('parent', 'open-implementer', { ...owner, threadId: 'other' })).rejects.toThrow('agent receipt');
  await expect(verifyTaskAgentReceipt('parent', 'wrong-step', owner)).rejects.toThrow('agent receipt');
  await expect(verifyTaskAgentReceipt('child', 'open-implementer', owner)).rejects.toThrow('no confirmed task run');
  installT3Observations({ parent, child: { ...child, run: { ...child.run, workflow: 'i247-task-implementation' } } });
  await expect(readTaskAgentReceipt('parent', 'open-implementer', owner)).resolves.toMatchObject({ runId: 'child' });
});

it('rejects a child from another management run and an agent from another environment', async () => {
  installT3Observations({ parent, child: { ...child, run: { ...child.run, parentRunId: 'unrelated' } } });
  await expect(verifyTaskAgentReceipt('parent', 'implementation', owner)).rejects.toThrow('does not belong');
  await expect(verifyManagementAgentReceipt('child', 'implementation', owner)).rejects.toThrow('did not confirm the management workflow');

  const remote = { ...briefing, environmentId: 'remote', name: 'implementation', result: 'candidate' };
  installT3Observations({ parent, child: { ...child, steps: [remote] } });
  await expect(verifyTaskAgentReceipt('parent', 'implementation', owner)).rejects.toThrow('agent receipt');
  await expect(verifyTaskAgentReceipt('parent', 'implementation', { ...owner, environment: 'remote' })).resolves.toBe('candidate');
});

it('verifies the original stopped refusal and a separately recorded retry thread', async () => {
  const refusal = 'https://github.com/team/target/pull/17#issuecomment-3';
  const stopped = { ...child, run: { ...child.run, status: 'stopped', detail: `Acceptance refused: ${refusal}` } };
  const retry = { run: { runId: 'retry', workflow: 'i247-retry-acceptance', parentRunId: null }, steps: [
    { ...briefing, name: 'briefing-acceptance', result: { briefingRead: true } },
    { ...briefing, name: 'decision-acceptance', result: { verdict: 'accept' } },
  ] };
  installT3Observations({ parent, child: stopped, retry });
  await expect(verifyRejectedAcceptance('parent', refusal)).resolves.toBeUndefined();
  await expect(verifyRejectedAcceptance('parent', 'other')).rejects.toThrow('not stopped at this published acceptance refusal');
  await expect(verifyAcceptanceRetryAgent('retry', owner)).resolves.toEqual({ verdict: 'accept' });
  await expect(verifyAcceptanceRetryAgent('parent', owner)).rejects.toThrow('did not confirm the recorded acceptance retry');
});

it('requires a terminal receipt for the exact retained workflow before upgrading', async () => {
  const workflow = 'i247-management';
  installT3Observations({
    stopped: { ...parent, run: { ...parent.run, runId: 'stopped', status: 'stopped' } },
    active: { ...parent, run: { ...parent.run, runId: 'active', status: 'waiting' } },
    other: { ...parent, run: { ...parent.run, runId: 'foreign', status: 'stopped' } },
    legacy: { ...parent, run: { ...parent.run, runId: 'legacy' } },
  });
  await expect(verifyTerminalManagementRun('stopped', workflow)).resolves.toBeUndefined();
  for (const id of ['active', 'other', 'legacy']) {
    await expect(verifyTerminalManagementRun(id, workflow)).rejects.toThrow('must reach a terminal state');
  }
  await expect(verifyTerminalManagementRun('stopped', 'different-workflow')).rejects.toThrow('must reach a terminal state');
});

it('revokes task write authority when the parent or the confirmed child is no longer live', async () => {
  const active = { ...parent, run: { ...parent.run, status: 'waiting' } };
  const running = { ...child, run: { ...child.run, status: 'running' } };
  installT3Observations({ parent: active, child: running });
  await expect(verifyActiveTaskRun('parent')).resolves.toBeUndefined();
  installT3Observations({ parent: active, child: { ...running, run: { ...running.run, retired: true } } });
  await expect(verifyActiveTaskRun('parent')).rejects.toThrow('did not confirm an active workflow run');
  installT3Observations({ parent: active, child: { ...running, run: { ...running.run, status: 'completed' } } });
  await expect(verifyActiveTaskRun('parent')).rejects.toThrow('did not confirm an active workflow run');
  installT3Observations({ parent, child: running });
  await expect(verifyActiveTaskRun('parent')).rejects.toThrow('did not confirm an active workflow run');
});
