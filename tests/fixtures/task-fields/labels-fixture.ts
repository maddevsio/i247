import { z } from 'zod';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { afterEach, vi } from 'vitest';
import { configuration } from '../config-fixture.js';
import { temporaryDirectory } from '../temp-directory.js';
import { newTaskState } from '../../../src/task/metadata.js';
import { issueInstallation } from '../github-update/issue-installation.js';
import { boardGraphql } from '../board-graphql-fixture.js';
import { githubGraphqlInputSchema } from '../input/github-request.js';
import { runSynchronousCli } from '../input/synchronous-cli.js';
const requestBody = z.record(z.string(), z.unknown());
const source = `## Problem / goal

Labels task.

## In scope

Labels and dependency waits.

## Out of scope

Migration.

## Acceptance criteria

- [ ] **AC-01** — make check and CI check green on the head SHA; independent review.
`;

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
const cleanup: (() => void)[] = [];
afterEach(() => { cleanup.splice(0).forEach(remove => remove()); vi.restoreAllMocks(); });
type Issue = { node_id: string; number: number; title: string; body: string; html_url: string; state: 'open' | 'closed'; labels: { name: string }[]; updated_at: string; pull_request?: object };

export function labelsFixture(repositoryOverride?: string) {
  const temp = temporaryDirectory('labels-driver-');
  cleanup.push(() => temp.remove());
  const config = configuration();
  const project = config;
  Object.assign(project.githubReadiness!, { testFixture: true, repository: repositoryOverride ?? project.githubReadiness!.repository });
  delete config.capacitySource;
  project.root = temp.path;
  project.tasks.driver = 'labels';
  project.context = {}; const installation = issueInstallation(config);
  const path = `${temp.path}/config.json`;
  writeFileSync(path, JSON.stringify(config));
  const repository = project.githubReadiness!.repository;
  const issues = new Map<number, Issue>();
  const labels = new Set<string>();
  const controls: { before?: (endpoint: string, method: string, input: Record<string, unknown>) => string | undefined } = {};
  const calls: { endpoint: string; method: string; input: Record<string, unknown> }[] = [];
  const add = (number: number, names = ['type:Task', 'priority:high', 'ready'], managed = true) => {
    const url = `https://github.com/${repository}/issues/${number}`;
    const state = newTaskState(url, source, '2026-11-16T08:00:00Z');
    const issue: Issue = { number, node_id: `issue-${number}`, title: `Task ${number}`, html_url: url, state: 'open', body: source, labels: names.map(name => ({ name })), updated_at: state.updatedAt };
    issues.set(number, issue);
    if (managed) installation.seed(state, source);
    return issue;
  };
  const gh = vi.mocked(execFileSync).mockReset().mockImplementation((command, args, options) => {
    if (command === 'git') return 'a'.repeat(40);
    const endpoint = args!.find(arg => arg.startsWith('repos/') || arg === 'user' || arg === 'graphql')!;
    const method = args!.includes('--method') ? args![args!.indexOf('--method') + 1] : 'GET';
    const input = options?.input ? requestBody.parse(JSON.parse(String(options.input))) : {};
    calls.push({ endpoint, method, input });
    const override = controls.before?.(endpoint, method, input);
    if (override !== undefined) return override;
    if (endpoint === 'user') return JSON.stringify({ login: project.githubReadiness!.bodyWriter });
    if (endpoint === 'graphql') {
      const { query } = githubGraphqlInputSchema.parse(input);
      if (/issueType|issueField|organization\(/.test(query)) throw new Error('Native fields requested by labels driver');
      return JSON.stringify({ data: boardGraphql([...issues.values()], [], query) });
    }
    const collection = collectionResponse(endpoint, method, args!, input, issues, labels, (number, names) => add(number, names, false));
    if (collection !== undefined) return collection;
    const number = Number(/\/issues\/(\d+)/.exec(endpoint)?.[1]);
    const issue = issues.get(number);
    if (!issue) throw new Error(`Unknown fixture endpoint: ${endpoint}`);
    mutateIssue(endpoint, method, args!, input, issue);
    return JSON.stringify(issue);
  });
  const command = (verb: string, values: Record<string, string> = {}): unknown => {
    const output: string[] = [];
    const flags = { config: path, format: 'json', ...values };
    runSynchronousCli([verb, ...Object.entries(flags).flatMap(([key, value]) => [`--${key}`, value])], text => output.push(text));
    return JSON.parse(output.join(''));
  };
  const configure = (types: string[], priorities: typeof project.priorities) => {
    project.tasks.types = types;
    project.priorities = priorities;
    writeFileSync(path, JSON.stringify(config));
  };
  return { config, project, path, repository, issues, labels, calls, add, gh, source, controls, configure, command, inInstallation: installation.run, read: installation.read, seed: installation.seed };
}

export function observeIssueComments(f: ReturnType<typeof labelsFixture>, number: number) {
  const endpoint = `repos/${f.repository}/issues/${number}/comments`;
  const comments: { id: number; body: unknown; html_url: string; user: { login: string } }[] = [];
  f.controls.before = (request, method, input) => {
    if (request.startsWith(endpoint + '?')) return JSON.stringify(comments);
    if (request !== endpoint || method !== 'POST') return;
    const id = comments.length + 1;
    const comment = { id, body: input.body, html_url: f.issues.get(number)!.html_url + `#issuecomment-${id}`, user: { login: f.project.githubReadiness!.bodyWriter } };
    comments.push(comment);
    return JSON.stringify(comment);
  };
  return comments;
}

function collectionResponse(endpoint: string, method: string, args: readonly string[], input: { name?: string; labels?: string[]; body?: string; title?: string }, issues: Map<number, Issue>, labels: Set<string>, add: (number: number, names?: string[]) => Issue) {
  if (endpoint.includes('/comments?')) return '[]';
  if (endpoint.includes('/labels?')) return labelPages(args, labels);
  if (endpoint.endsWith('/labels') && !endpoint.includes('/issues/')) { labels.add(input.name!); return '{}'; }
  if (endpoint.includes('/issues?')) {
    const rows = [...issues.values()].filter(issue => !endpoint.includes('state=open') || issue.state === 'open');
    return args!.includes('--jq') ? rows.map(row => JSON.stringify(row)).join('\n') : JSON.stringify(rows);
  }
  if (endpoint.endsWith('/issues') && method === 'POST') {
    const issue = add(90, input.labels);
    issue.body = input.body!; issue.title = input.title!;
    return JSON.stringify(issue);
  }
  return undefined;
}

function labelPages(args: readonly string[], labels: Set<string>) {
  if (args.includes('--slurp') || !args.includes('--paginate') || !args.includes('--include') || args[args.indexOf('--jq') + 1] !== '.[]') {
    throw new Error('Expected paginated label rows with headers and no --slurp');
  }
  const headers = 'HTTP/2.0 200 OK\nContent-Type: application/json\r\nX-Ratelimit-Remaining: 4900\r\n\r\n';
  const rows = [...labels].map(name => JSON.stringify({ name }));
  const pages = [rows.slice(0, 100), rows.slice(100)];
  return pages.filter((rows, index) => index === 0 || rows.length > 0).map(rows => headers + rows.join('\n')).join('\n');
}

function mutateIssue(endpoint: string, method: string, args: readonly string[], input: { body?: string; labels?: string[] }, issue: Issue) {
  if (endpoint.includes('/labels/')) issue.labels = issue.labels.filter(label => !endpoint.endsWith(encodeURIComponent(label.name)));
  else if (endpoint.endsWith('/labels')) issue.labels.push({ name: String(args.find(arg => arg.startsWith('labels[]='))).slice(9) });
  else if (method === 'PATCH') { if (input.body !== undefined) issue.body = input.body; if (input.labels) issue.labels = input.labels.map((name: string) => ({ name })); }
}

const labelNames = z.array(z.string());

export function respondToScopedIssueLabels(f: ReturnType<typeof labelsFixture>, endpoint: string, method: string, input: Record<string, unknown>, dropActive = false) {
  const route = /\/issues\/(\d+)\/labels(?:\?|\/|$)/.exec(endpoint);
  if (!route) return;
  const issue = f.issues.get(Number(route[1]))!;
  if (method === 'POST') {
    const added = labelNames.parse(input.labels).filter(name => !dropActive || !name.endsWith(':i247-active'));
    issue.labels.push(...added.map(name => ({ name })));
  }
  if (method === 'DELETE') {
    const name = decodeURIComponent(endpoint.split('/').at(-1)!);
    issue.labels = issue.labels.filter(label => label.name !== name);
  }
  return JSON.stringify(issue.labels);
}
