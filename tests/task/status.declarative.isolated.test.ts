import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { requirementsText } from '../../src/cli/markdown-source.js';
import { runCli } from '../../src/cli/cli.js';
import { decisionCommentBody } from '../../src/cli/verb-publication.js';
import { loadConfig } from '../../src/config/file.js';
import { workflowDatabasePath } from '../../src/config/state/workflow-migrations.js';
import * as github from '../../src/pr/observation.js';
import { decisionNotes, decisionRequest } from '../../src/publication/workflow-decision-comment.js';
import { recordQueueAssignment } from '../../src/runtime/management-queue-state.js';
import { bindWorkflowImplementer, managementKey, recordManagementRun, recordWorkflowCandidate, saveWorkflowDecision } from '../../src/runtime/management-state.js';
import { nativeCiEvidence } from '../fixtures/fixture.js';
import { bodyTime, canonicalText, githubFixture } from '../fixtures/github-fixture.js';
import { declarativeStartupYaml, withStartupFixture } from '../fixtures/onboarding/startup.js';

type Startup = Parameters<Parameters<typeof withStartupFixture>[0]>[0];

async function textBriefing(path: string) {
  let output = '';
  await runCli(['briefing', '--config', path, '--issue', '8', '--role', 'product-acceptance', '--section', 'all'], line => { output += line; });
  return output;
}

async function recordedTask({ config: original, path }: Startup) {
  const native = githubFixture('test-spy');
  const repository = native.config.githubReadiness!.repository;
  const yaml = declarativeStartupYaml(original, { environmentId: 'fixture', ref: 'i247-management', project: 'fixture', taskBase: 'main' });
  yaml.setIn(['githubReadiness', 'repository'], repository);
  yaml.setIn(['githubReadiness', 'ciSource', 'repository'], repository);
  yaml.setIn(['githubReadiness', 'bodyWriter'], 'workflow-bot');
  yaml.setIn(['delivery', 'freshness'], 'head-contains-base');
  writeFileSync(path, String(yaml));
  const config = loadConfig(path);
  const contract = config.githubReadiness!;
  const key = managementKey(path);
  const parent = 'replacement';
  const issue = 8;
  const head = native.pull.head.sha;
  const base = 'b'.repeat(40);
  const revision = { base, tested: head };
  const worker = { threadId: 'implementer-thread', environment: 'fixture' };
  native.issues.get(issue)!.body = canonicalText;
  Object.assign(native.pull.base, { sha: base, repo: { full_name: repository } });
  Object.assign(native.pull, { draft: false, body: 'Closes #8\n' });
  native.pull.head.ref = 'i247/issue-8';
  native.ciSpy.mockImplementation((_settings, request) => ({
    ...nativeCiEvidence(), candidate_sha: request.sha!, tested_sha: request.sha!, base_sha: null,
  }));
  vi.spyOn(github, 'baseBehind').mockReturnValue(0);
  await recordManagementRun(config, key, () => ({ runId: parent, workflow: 'i247-management', status: 'running' }));
  const requirements = createHash('sha256').update(requirementsText(canonicalText, contract.taskSections)).digest('hex');
  const assignment = (await recordQueueAssignment(config, key,
    { parent, checkpoint: 'queue-1-select-8', coordinator: { ...worker, threadId: 'coordinator-thread' }, issue },
    () => ({ requirements, external: [] })))!;
  await expect(textBriefing(path)).resolves.toContain(`candidate unregistered\nreview: unknown · acceptance: unknown`);
  await bindWorkflowImplementer(config, key, assignment, worker);
  const candidate = await recordWorkflowCandidate(config, key, assignment, worker, { repository, pr: 17, head });
  const comments = new Map<string, object>();
  const githubRead = github.github;
  vi.spyOn(github, 'github').mockImplementation((endpoint, ...args) => comments.get(endpoint) ?? githubRead(endpoint, ...args));
  for (const [id, purpose, verdict, origin] of [[1, 'review', 'approve', 'original/issue-8'], [2, 'acceptance', 'accept', assignment.run]] as const) {
    const url = `https://github.com/${repository}/pull/17#issuecomment-${id}`;
    const notes = `Independent ${purpose} evidence.`;
    const policy = contract.decisions![purpose];
    const request = decisionRequest({ ...assignment, run: origin }, candidate, purpose, false, revision);
    comments.set(`repos/${repository}/issues/comments/${id}`, {
      body: decisionCommentBody(head, verdict, decisionNotes(notes, revision), request, policy.marker),
      html_url: url, user: { login: contract.bodyWriter }, created_at: bodyTime,
    });
    await saveWorkflowDecision(config, key, assignment, candidate, { purpose, verdict, notes, revision,
      thread: { ...worker, threadId: purpose } }, url);
  }
  const db = new (process.getBuiltinModule('node:sqlite').DatabaseSync)(workflowDatabasePath(config));
  try { db.exec("UPDATE workflow_revision_decision SET origin_run = 'original/issue-8' WHERE purpose = 'review'"); }
  finally { db.close(); }

  return { native, path, head, base, assignment };
}

it('shows the same exact workflow evidence in task-status, pr-status and the acceptor briefing', async () => {
  await withStartupFixture(async fixture => {
    const { native, path, head, base, assignment } = await recordedTask(fixture);
    const read = async (verb: string, ...flags: string[]) => {
      let output = '';
      await runCli([verb, '--config', path, '--issue', '8', '--format', 'json', ...flags], text => { output += text; });
      return JSON.parse(output) as unknown;
    };
    const decisions = ['review', 'acceptance'].map(purpose => ({ purpose, decision: { verdict: 'passed', sha: head } }));
    await expect(read('task-status')).resolves.toMatchObject({ workflowAssignment: assignment, candidate: head, decisions });
    await expect(read('briefing', '--role', 'product-acceptance')).resolves.toMatchObject({ workflowTask: { assignment, candidate: head, decisions } });
    await expect(read('pr-status', '--pr', '17')).resolves.toMatchObject({ cycle: assignment.run, head, owner: asymmetric.any(String),
      rows: ['TASK-IMPL', 'TASK-CHECK', 'TASK-REVIEW', 'TASK-ACCEPTANCE'].map(id => ({ id, verdict: 'passed' })) });
    native.pull.base.sha = 'e'.repeat(40);
    await expect(read('task-status')).resolves.toMatchObject({ decisions: [{ decision: null }, { decision: null }] });
    native.pull.base.sha = base;
    native.ciSpy.mockReturnValueOnce({ ...nativeCiEvidence(), candidate_sha: head, tested_sha: head, base_sha: null, status: 'pending' });
    await expect(read('task-status')).resolves.toMatchObject({ decisions });
    native.ciSpy.mockReturnValueOnce({ ...nativeCiEvidence(), candidate_sha: head, tested_sha: head, base_sha: null, status: 'unavailable' });
    await expect(read('task-status')).resolves.toMatchObject({ decisions: [{ decision: null }, { decision: null }] });
    const exact = { ...nativeCiEvidence(), candidate_sha: head, tested_sha: head, base_sha: null };
    for (const changes of [{ candidate_sha: 'f'.repeat(40) }, { tested_sha: null }, { tested_sha: 'f'.repeat(40) },
      { identity: 'merge-result' as const }, { status: 'stale' as const }]) {
      native.ciSpy.mockReturnValueOnce({ ...exact, ...changes });
      await expect(read('task-status')).resolves.toMatchObject({ decisions: [{ decision: null }, { decision: null }] });
    }
    native.pull.head.sha = 'd'.repeat(40);
    await expect(read('pr-status', '--pr', '17')).resolves.toMatchObject({
      rows: asymmetric.arrayContaining(['TASK-IMPL', 'TASK-REVIEW', 'TASK-ACCEPTANCE'].map(id => ({ id, verdict: 'unknown' })).map(value => asymmetric.objectContaining(value))),
    });
  });
});
