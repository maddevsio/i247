import { readFileSync, readlinkSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const [statePath, context, area, action, ...args] = process.argv.slice(2);
const { text, reviewUrl, release, previous } = JSON.parse(context);
const state = JSON.parse(readFileSync(statePath, 'utf8'));

if (area === 'thread') {
  assert.equal(args[0], 'reviewer');
  console.log(JSON.stringify({ messages: [{ role: state.systemRole, text: state.briefingText || text }] }));
} else if (action === 'resume') {
  assert.deepEqual(args, ['--json', 'child']);
  assert.equal(readlinkSync(previous), release);
  state.resumes++;
  if (!state.failResume) state.status = state.progress;
  writeFileSync(statePath, JSON.stringify(state));
  if (state.failResume) throw new Error('native resume failed');
} else if (args.at(-1) === 'parent') {
  console.log(JSON.stringify({
    run: { runId: 'parent', workflow: 'i247-management', parentRunId: null, status: 'waiting' },
    steps: [{ name: 'run-assigned-task/start', kind: 'step', status: 'completed', result: state.foreignChild && state.resumes ? 'unexpected-child' : 'child', threadId: null, environmentId: null }],
  }));
} else {
  const pending = state.failedStep ? 'failed' : 'running';
  const record = { name: 'record-review', kind: 'step', status: state.status === 'completed' ? 'completed' : pending, threadId: null, environmentId: null };
  const agent = { kind: 'agent', status: 'completed', threadId: 'reviewer', environmentId: state.briefingEnvironment };
  if (state.status === 'running') writeFileSync(statePath, JSON.stringify({ ...state, status: 'completed' }));
  console.log(JSON.stringify({
    run: {
      runId: state.foreignChild && state.resumes ? 'unexpected-child' : state.runId, workflow: 'i247-task-implementation', parentRunId: 'parent', status: state.status, retired: state.retired,
      detail: state.status === 'completed' ? null : 'record-review: An error occurred: Live writes require a verified release; use the current writer',
    },
    steps: [
      { ...record, result: { approved: false, publication: reviewUrl } },
      { ...agent, name: 'briefing-review', result: { briefingRead: state.briefingRead } },
      { ...agent, name: 'decision-review', threadId: state.threadId, environmentId: state.environmentId, result: { head: state.head } },
    ],
  }));
}
