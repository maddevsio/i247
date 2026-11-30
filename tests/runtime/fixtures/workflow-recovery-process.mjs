import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const [statePath, context, area, action, ...args] = process.argv.slice(2);
const { text, revision } = JSON.parse(context);
const state = JSON.parse(readFileSync(statePath, 'utf8'));

if (area === 'thread') {
  assert.equal(args[0], 'reviewer');
  console.log(JSON.stringify({ messages: [{ role: state.systemRole, text: state.briefingText || text }] }));
} else if (action === 'show' && args.at(-1) === 'parent') {
  console.log(JSON.stringify({
    run: { runId: 'parent', workflow: 'i247-management', parentRunId: null, status: 'waiting' },
    steps: [{ name: 'run-assigned-task/start', kind: 'step', status: 'completed', result: 'child', threadId: null, environmentId: null }],
  }));
} else {
  assert.equal(action, 'show');
  assert.equal(args.at(-1), 'child');
  const record = { name: `record-${state.suffix}`, kind: 'step', status: 'failed', threadId: null, environmentId: null };
  const agent = { kind: 'agent', status: 'completed', threadId: 'reviewer', environmentId: state.briefingEnvironment };
  console.log(JSON.stringify({
    run: {
      runId: 'child', workflow: 'i247-task-implementation', parentRunId: state.childParent, status: state.status, retired: false,
      detail: state.status === 'completed' ? null : `${record.name}: An error occurred: Live writes require a verified release; use the current writer`,
    },
    steps: [
      { ...record, result: null },
      { ...agent, name: `briefing-${state.suffix}`, result: { briefingRead: state.briefingRead } },
      { ...agent, name: `decision-${state.suffix}`, threadId: state.threadId, environmentId: state.environmentId, result: { head: state.head, ...revision, verdict: 'changes', notes: 'Exact decision.' } },
    ],
  }));
}
