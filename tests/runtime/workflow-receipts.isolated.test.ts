import * as os from 'node:os';
import { writeT3WorkflowJournal } from '../fixtures/workflow-implementation/journal.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import { cliCommand } from '../../src/runtime/cli-command.js';
import { activeDispatchTask, confirmedDeliveryNotice, readTaskAgentReceipt, verifyAcceptanceRetryAgent, verifyActiveTaskRun, verifyManagementAgentReceipt, verifyManagementQueueCoordinator, verifyRejectedAcceptance, verifyTaskAgentReceipt, verifyTerminalManagementRun } from '../../src/runtime/workflow-receipts.js';

vi.mock('node:os', { spy: true });
vi.mock('../../src/runtime/cli-command.js', () => ({ cliCommand: vi.fn() }));

afterEach(() => vi.unstubAllEnvs());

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

it('requires a completed acknowledgment from the original management agent step', () => {
  const home = temporaryDirectory('delivery-notice-journal-');
  onTestFinished(home.remove);
  vi.stubEnv('T3CODE_HOME', home.path);
  const receipt = { run: 'parent', name: 'notify', threadId: owner.threadId };
  const accepted = { ...briefing, name: receipt.name, result: { received: true } };
  const record = (step: typeof accepted, workflow = parent.run.workflow) => {
    writeT3WorkflowJournal(home.path, [{ run: { ...parent.run, workflow, status: 'stopped' }, steps: [step] }], receipt.run);
  };
  record(accepted);
  expect(confirmedDeliveryNotice(receipt)).toBe(true);
  expect(confirmedDeliveryNotice({ ...receipt, name: 'missing' })).toBe(false);
  expect(confirmedDeliveryNotice({ ...receipt, threadId: 'other' })).toBe(false);
  record({ ...accepted, result: { received: false } });
  expect(confirmedDeliveryNotice(receipt)).toBe(false);
  record({ ...accepted, status: 'cancelled' });
  expect(confirmedDeliveryNotice(receipt)).toBe(false);
  record({ ...accepted, kind: 'step' });
  expect(confirmedDeliveryNotice(receipt)).toBe(false);
  record(accepted, 'i247-task');
  expect(confirmedDeliveryNotice(receipt)).toBe(false);
});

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

it('checks required decision sections in the recorded receipt regardless of their order', async () => {
  const required = ['Checks and next action', 'Independent decision', 'Workflow route', 'Role rules', 'Project and role context'];
  const review = (sectionsRead: string[]) => ({
    ...child, steps: [
      { ...briefing, name: 'briefing-review', result: { sectionsRead } },
      { ...briefing, name: 'decision-review', result: 'decision' },
    ],
  });
  const verify = () => verifyTaskAgentReceipt('parent', 'decision-review', owner, 'briefing-review');
  installT3Observations({ parent, child: review(required) });
  await expect(verify()).resolves.toBe('decision');
  installT3Observations({ parent, child: review(required.filter(section => section !== 'Independent decision')) });
  await expect(verify()).rejects.toThrow('did not confirm reading');
  const sectionsRead = required.filter(section => section !== 'Independent decision');
  installT3Observations({ parent, child: { ...child, steps: child.steps.map(step =>
    step.name === 'open-implementer' ? { ...step, result: { sectionsRead } } : step) } });
  await expect(verifyTaskAgentReceipt('parent', 'implementation', owner, 'open-implementer')).resolves.toBe('candidate');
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

it('requires terminal metadata for the exact retained workflow with a long journal', async () => {
  const workflow = 'i247-management';
  const host = temporaryDirectory('terminal-workflow-journal-');
  vi.stubEnv('T3CODE_HOME', host.path);
  vi.mocked(cliCommand).mockClear();
  try {
    const fixtures = ['stopped', 'waiting'].map(status => ({
      run: { ...parent.run, runId: status, status, detail: 'queue checkpoint' }, steps: [],
    }));
    writeT3WorkflowJournal(host.path, fixtures, 'stopped');
    await expect(verifyTerminalManagementRun('stopped', workflow)).resolves.toBeUndefined();
    await expect(verifyTerminalManagementRun('waiting', workflow)).rejects.toThrow('waiting: queue checkpoint');
    await expect(verifyTerminalManagementRun('missing', workflow)).rejects.toThrow('must reach a terminal state');
    await expect(verifyTerminalManagementRun('stopped', 'different-workflow')).rejects.toThrow('must reach a terminal state');
    writeT3WorkflowJournal(host.path, [
      ...fixtures,
      { run: { ...child.run, parentRunId: 'stopped', status: 'paused', detail: 'record-candidate: write refused' }, steps: [] },
    ], 'stopped');
    await expect(verifyTerminalManagementRun('stopped', workflow))
      .rejects.toThrow('Task workflow child must reach a terminal state before update (paused: record-candidate: write refused)');
    writeT3WorkflowJournal(host.path, [{ run: { ...child.run, parentRunId: 'stopped', status: 'running' }, steps: [] }], 'stopped');
    await expect(verifyTerminalManagementRun('stopped', workflow))
      .rejects.toThrow('Task workflow child must reach a terminal state before update (running).');
    expect(cliCommand).not.toHaveBeenCalled();
  } finally {
    host.remove();
  }
});

it('binds each queued receipt to its issue invocation without reading unrelated management history', async () => {
  const queued = [878, 879].map(issue => ({
    ...parent.steps[0], name: `run-queued-task-${issue}/start`, result: `child-${issue}`,
  }));
  const childFor = (issue: number) => ({
    ...child, run: { ...child.run, runId: `child-${issue}`, workflow: 'i247-task-implementation' },
    steps: child.steps.map(step => step.name === 'implementation' ? { ...step, result: issue } : step),
  });
  const host = temporaryDirectory('workflow-journal-');
  const home = vi.mocked(os.homedir).mockReturnValue(host.path);
  vi.stubEnv('T3CODE_HOME', undefined);
  vi.mocked(cliCommand).mockClear();
  try {
    expect(() => verifyManagementQueueCoordinator('parent', owner, 'missing-selection')).toThrow('local T3 workflow journal');
    vi.stubEnv('T3CODE_HOME', host.path);
    const recheck = { ...parent.steps[0], name: 'run-queued-recheck-879-2/start', result: 'child-new' };
    const refreshed = childFor(879);
    refreshed.run.runId = recheck.result;
    refreshed.steps = refreshed.steps.map(step => step.name === 'implementation' ? { ...step, result: 'fresh' } : step);
    writeT3WorkflowJournal(host.path, [{ ...parent, steps: [...queued, recheck, parent.steps[1]] }, childFor(878), childFor(879), refreshed], 'parent');
    expect(() => verifyManagementQueueCoordinator('parent', owner, 'missing-selection')).toThrow('agent receipt');
    expect(() => verifyManagementQueueCoordinator('child-878', owner, 'missing-selection')).toThrow('did not confirm the management workflow');
    expect(() => verifyManagementQueueCoordinator('parent', { ...owner, threadId: 'wrong-thread' }, 'missing-selection')).toThrow('agent receipt');
    await expect(verifyTaskAgentReceipt('parent/issue-878', 'implementation', owner, 'open-implementer')).resolves.toBe(878);
    await expect(verifyTaskAgentReceipt('parent/issue-879', 'implementation', owner)).resolves.toBe(879);
    await expect(verifyTaskAgentReceipt('parent/issue-880', 'implementation', owner)).rejects.toThrow('no confirmed task run');
    await expect(verifyTaskAgentReceipt('parent/issue-879', 'implementation', owner, 'open-implementer', 2)).resolves.toBe('fresh');
    await expect(verifyActiveTaskRun('parent/issue-879', 2)).resolves.toBeUndefined();
    expect(activeDispatchTask('parent/issue-879')).toBe('child-new');
    expect(activeDispatchTask('parent/issue-878')).toBe('child-878');
    writeT3WorkflowJournal(host.path, [{ ...parent, steps: [parent.steps[0]] }, child], 'parent');
    expect(activeDispatchTask('parent')).toBe('child');
    const additional = { ...refreshed, run: { ...refreshed.run, runId: 'child-extra' } };
    const anotherStart = { ...recheck, name: 'run-queued-recheck-879-3/start', result: additional.run.runId };
    writeT3WorkflowJournal(host.path, [{ ...parent, steps: [anotherStart] }, additional], 'parent');
    expect(() => activeDispatchTask('parent/issue-879')).toThrow('more than one active recheck');
    expect(cliCommand).not.toHaveBeenCalled();
  } finally {
    home.mockRestore();
    host.remove();
  }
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
