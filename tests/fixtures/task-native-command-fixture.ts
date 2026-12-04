import { githubGraphqlInputSchema, githubIssueWriteSchema, readGithubInput } from './input/github-request.js';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { vi } from 'vitest';
import { nativeFixture, nativePage, nativeRate, nativeProjectFixture } from './native-fixture.js';
import { issueInstallation } from './github-update/issue-installation.js';

const taskPatchSchema = githubIssueWriteSchema.partial();

export const taskSource = '## Problem / goal\n\nResult.\n\n## In scope\n\nWork.\n\n## Out of scope\n\nOther work.\n\n## Acceptance criteria\n\n- [ ] **AC-01** — make check and CI check green on the head SHA; independent review.';
export function taskCommandScenario() {
  const { temp, config, configPath: path } = nativeProjectFixture('native-task-command-');
  const installation = issueInstallation(config);
  writeFileSync(path, JSON.stringify(config));
  const input = `${temp.path}/task.md`; writeFileSync(input, taskSource);
  const native = nativeFixture(90);
  const issue = { number: 90, body: '', labels: [] as { name: string }[], html_url: native.url, state: 'open' };
  let created = false;
  const calls: string[] = [];
  vi.spyOn(Atomics, 'wait').mockReturnValue('timed-out');
  const execute = vi.mocked(execFileSync).mockReset().mockImplementation((command, args, options) => {
    if (command === 'git') return 'a'.repeat(40);
    calls.push(args!.join(' '));
    if (args!.includes('graphql')) {
      const { query } = readGithubInput(options, githubGraphqlInputSchema);
      return JSON.stringify({ data: nativeResponse(query, native) });
    }
    if (args!.includes('--paginate')) return created ? JSON.stringify({ ...issue, title: 'Native task' }) : '';
    if (args![1] === 'user') return '{"login":"blitz-1306"}';
    if (args!.includes('POST')) { const payload = readGithubInput(options, githubIssueWriteSchema); issue.body = payload.body; issue.labels = payload.labels.map(name => ({ name })); created = true; }
    if (args!.includes('PATCH')) { const payload = readGithubInput(options, taskPatchSchema); if (payload.body !== undefined) issue.body = payload.body; if (payload.labels) issue.labels = payload.labels.map(name => ({ name })); }
    return JSON.stringify(issue);
  });
  const values = { config: path, project: 'example', role: 'coordinator', session: 'coordinator-session', title: 'Native task', state: 'auto', priority: 'high', format: 'json', 'input-file': input };
  const output: string[] = [];
  return { temp, config, input, native, issue, values, output, execute, calls, state: () => installation.read(issue.html_url, issue.body)! };
}

function nativeResponse(query: string, native: ReturnType<typeof nativeFixture>) {
  if (query.includes('organization(')) return { organization: { issueFields: { nodes: [{ __typename: 'IssueFieldSingleSelect', id: 'priority', name: 'Priority', options: [{ id: 'high', name: 'High' }, { id: 'urgent', name: 'Urgent' }] }], pageInfo: nativePage }, issueTypes: { nodes: [{ id: 'task', name: 'Task', isEnabled: true }, { id: 'bug', name: 'Bug', isEnabled: true }], pageInfo: nativePage } }, rateLimit: nativeRate };
  if (query.startsWith('mutation')) {
    if (query.includes('setIssueFieldValue')) native.issueFieldValues.nodes = [{ __typename: 'IssueFieldSingleSelectValue', field: { id: 'priority', name: 'Priority' }, optionId: 'high', value: 'High' }];
    if (query.includes('updateIssue')) native.issueType = query.includes('"bug"') ? { id: 'bug', name: 'Bug' } : { id: 'task', name: 'Task' };
    return { change: { clientMutationId: null } };
  }
  return { repository: { issue: native }, rateLimit: nativeRate };
}

export function nativeTaskCase(run: (scenario: ReturnType<typeof taskCommandScenario>) => void) {
  const scenario = taskCommandScenario();
  try { run(scenario); } finally { scenario.temp.remove(); }
}
