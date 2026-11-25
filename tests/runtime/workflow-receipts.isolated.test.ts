import { expect, it, vi } from 'vitest';
import { cliCommand } from '../../src/runtime/cli-command.js';
import { verifyTaskAgentReceipt } from '../../src/runtime/workflow-receipts.js';

vi.mock('../../src/runtime/cli-command.js', () => ({ cliCommand: vi.fn() }));

const owner = { threadId: 'worker', environment: 'environment' };
const parent = { run: { runId: 'parent', workflow: 'i247-management', parentRunId: null }, steps: [{
  name: 'run-assigned-task/start', kind: 'step', status: 'completed', result: 'child', threadId: null, environmentId: null,
}] };
const child = { run: { runId: 'child', workflow: 'i247-task', parentRunId: 'parent' }, steps: [{
  name: 'open-implementer', kind: 'agent', status: 'completed', result: 'ready', threadId: 'worker', environmentId: null,
}] };

it('follows the confirmed child workflow and verifies the completed agent receipt', async () => {
  vi.mocked(cliCommand).mockReturnValue([process.execPath, '-e',
    'const data = JSON.parse(process.argv[1]); console.log(JSON.stringify(data[process.argv.at(-1)]));',
    JSON.stringify({ parent, child })]);
  await expect(verifyTaskAgentReceipt('parent', 'open-implementer', owner)).resolves.toBe('ready');
  await expect(verifyTaskAgentReceipt('parent', 'open-implementer', { ...owner, threadId: 'other' })).rejects.toThrow('agent receipt');
  await expect(verifyTaskAgentReceipt('parent', 'wrong-step', owner)).rejects.toThrow('agent receipt');
  await expect(verifyTaskAgentReceipt('child', 'open-implementer', owner)).rejects.toThrow('no confirmed task run');
});
