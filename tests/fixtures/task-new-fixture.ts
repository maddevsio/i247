import { githubBodySchema, githubGraphqlInputSchema, githubIssueWriteSchema, readGithubInput } from './input/github-request.js';
import { execFileSync } from 'node:child_process';
import * as files from 'node:fs';
import { afterEach, vi } from 'vitest';
import * as cli from '../../src/cli/cli.js';
import * as creation from '../../src/task/task-new.js';
import { configuration } from './fixture.js';
import { bodyTime } from './github-fixture.js';
import { issueInstallation } from './github-update/issue-installation.js';
import { nativeGithubFixture } from './native-github-fixture.js';
import { temporaryDirectory } from './temp-directory.js';

const cleanups: (() => void)[] = [];
afterEach(() => { for (const cleanup of cleanups.splice(0)) cleanup(); vi.useRealTimers(); });
vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
export const quality = '- [ ] **AC-02** — make check and CI check are green on the head SHA; independent review.';
export const source = `## Problem / goal\n\nCreate bounded tasks.\n\n## In scope\n\n- Validation.\n\n## Out of scope\n\n- Migration.\n\n## Acceptance criteria\n\n- [ ] **AC-01** — Validates input.\n${quality}\n`;
const taskPatchSchema = githubIssueWriteSchema.partial();

export function scenario() {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(bodyTime));
  const temp = temporaryDirectory('task-new-');
  cleanups.push(() => temp.remove());
  const input = `${temp.path}/task.md`;
  const configPath = `${temp.path}/config.json`;
  const config = configuration();
  config.root = temp.path; config.context = {};
  const installed = issueInstallation(config);
  const native = nativeGithubFixture(config.githubReadiness!.repository);
  for (const number of [1, 2, 3, 90]) native.add(number).state = number === 90 ? 'OPEN' : 'CLOSED';
  native.issues.get(90)!.issueType = null;
  files.writeFileSync(configPath, JSON.stringify(config));
  files.writeFileSync(input, source);
  const output: string[] = [];
  const args = ['--config', configPath, '--role', 'coordinator', '--session', 'actual-thread', '--title', 'New task', '--state', 'auto', '--priority', 'high', '--format', 'json', '--input-file', input, 'task-new'];
  const textArgs = args.map(arg => arg === 'json' ? 'text' : arg);
  const run = (extra: string[] = [], base = args) => cli.runCli([...base, ...extra], text => output.push(text));
  const own = (extra: Record<string, string | boolean | undefined> = {}) => installed.run(() => creation.runTaskNew({ config: configPath, project: 'example', role: 'coordinator', session: 'actual-thread', title: 'New task', state: 'auto', priority: 'high', format: 'json', 'input-file': input, ...extra }, ['task-new'], text => output.push(text)));
  const gh = vi.mocked(execFileSync);
  gh.mockReset();
  let savedBody = '';
  let labels: { name: string }[] = [];
  const htmlUrl = 'https://github.com/maddevsio/i247/issues/90';
  gh.mockImplementation((command, args, options) => {
    if (command === 'git') return 'a'.repeat(40);
    if (args!.includes('graphql')) { const payload = readGithubInput(options, githubGraphqlInputSchema); return JSON.stringify({ data: native.respond(payload.query, payload.variables) }); }
    if (args!.includes('--paginate')) return '';
    if (args!.includes('PATCH')) {
      const payload = readGithubInput(options, taskPatchSchema);
      savedBody = payload.body ?? savedBody;
      labels = payload.labels?.map(name => ({ name })) ?? labels;
      return '{}';
    }
    if (String(args![1]).endsWith('/issues/90')) return JSON.stringify({ number: 90, html_url: htmlUrl, state: 'open', body: savedBody, labels });
    if (args!.includes('POST')) { savedBody = readGithubInput(options, githubBodySchema).body; return JSON.stringify({ number: 90, html_url: htmlUrl, body: savedBody }); }
    if (args![1] === 'user') return JSON.stringify({ login: config.githubReadiness!.bodyWriter });
    const number = Number(String(args![1]).split('/').at(-1));
    return JSON.stringify({ number, state: 'closed' });
  });
  const issuePosts = () => gh.mock.calls.filter(([, args]) => args?.includes('POST') && !args.includes('graphql'));
  return { input, configPath, config, native, output, args, textArgs, run, own, gh, read: installed.read, issuePosts, description: () => savedBody,
    facts: () => installed.read(htmlUrl, savedBody) };
}
