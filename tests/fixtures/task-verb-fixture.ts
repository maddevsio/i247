import { readTrackedConfig } from '../../src/config/tracked-config.js';
import { writeFileSync } from 'node:fs';
import { coreStore } from '../../src/config/state/core-store.js';
import * as graph from '../../src/github/github-graphql.js';
import * as child from 'node:child_process';
import { afterAll, beforeEach, expect, onTestFinished, vi } from 'vitest';
import * as githubProcess from '../../src/github/github-process.js';
import { runTaskVerb } from '../../src/task/task-verbs.js';
import { dependencyHeader } from './dependency-fixture.js';
import * as fixtureData from './fixture.js';
import { canonicalState, githubFixture } from './github-fixture.js';
import { githubBodySchema, readGithubInput } from './input/github-request.js';
import * as issueState from '../../src/publication/installation-issue-state.js';
const { actors, candidateSha, fixtureConfigFile, previousSha } = fixtureData;
export const verbState = {} as { f: ReturnType<typeof githubFixture>; comments: { html_url: string; body: string; user: { login: string } }[]; uncertain: string; readback: boolean; branchExists: boolean };

export const fixtureFile = fixtureConfigFile({ taskStartReceipt: true });

afterAll(fixtureFile.remove);

vi.mock('node:child_process', () => ({ execFileSync: vi.fn(), spawnSync: vi.fn() }));

export function run(command: string, fields = {}, actor = actors.implementer) {
  return runTaskVerb(verbState.f.config, actor, { command, projectId: 'example', issue: 8, ...fields });
}

export const assign = (role = 'reviewer', session = role) => run('task-assign', { targetRole: role, targetSession: session }, actors.coordinator);

export const review = (verdict = 'approve') => run('review', { pr: 17, verdict, notes: 'Independent evidence' }, actors.reviewer);

export function afterIssueFactsSaved(observe: (state: Parameters<typeof issueState.saveIssueFacts>[0]) => void) {
  const save = issueState.saveIssueFacts;
  const spy = vi.spyOn(issueState, 'saveIssueFacts').mockImplementation((...args) => {
    save(...args);
    observe(args[0]);
  });
  onTestFinished(() => spy.mockRestore());
  return spy;
}

export const mergeCalls = () => vi.mocked(child.execFileSync).mock.calls.filter(c => c[1]?.[0] === 'pr');

export function recoverDelivery(failure: string, reason: string) {
  verbState.uncertain = failure;
  expect(() => run('deliver', { pr: 17 }, actors.coordinator)).toThrow(reason);
  verbState.uncertain = '';
  return run('deliver', { pr: 17 }, actors.coordinator);
}

beforeEach(() => {
  vi.spyOn(githubProcess, 'githubCore').mockReturnValue(null);
  vi.mocked(child.execFileSync).mockReset();
  verbState.f = githubFixture();
  verbState.f.config.githubReadiness!.taskDefaults!.outcomes.push(
    { id: 'REVIEW', meaning: 'Independent review', source: 'review', next: 'Review candidate', requiredForDelivery: false },
    { id: 'ACCEPTANCE', meaning: 'Independent acceptance', source: 'decision', next: 'Accept candidate', requiredForDelivery: false },
  );
  const configured = coreStore(readTrackedConfig(fixtureFile.path)).read()!;
  coreStore(verbState.f.config).update((state, save) => {
    state!.bindings = configured.bindings;
    save(state!);
  });
  writeFileSync(fixtureFile.path, JSON.stringify(verbState.f.config));
  verbState.comments = []; verbState.uncertain = ''; verbState.readback = true; verbState.branchExists = true;
  const transport = vi.mocked(child.execFileSync).getMockImplementation()!;
  vi.mocked(child.execFileSync).mockImplementation((command, args, options) => {
    const endpoint = String(args?.[1]);
    if (endpoint.endsWith('/branches/main')) return transport(command, args, options);
    if (endpoint.includes('/branches/')) {
      if (!verbState.branchExists) throw Object.assign(new Error('Not found'), { stderr: 'gh: Not Found (HTTP 404)' });
      return JSON.stringify({ protected: false, commit: { sha: candidateSha } });
    }
    if (endpoint.includes('/git/refs/heads/')) { verbState.branchExists = false; return ''; }
    if (args?.[0] === 'pr') {
      verbState.f.pull.merged = verbState.uncertain !== 'unmerged';
      if (verbState.uncertain === 'changed') verbState.f.pull.head.sha = previousSha;
      if (verbState.uncertain === 'merge') throw new Error('Merge outcome uncertain');
      return '';
    }
    if (args?.[0] === 'issue') { if (verbState.uncertain !== 'closure') verbState.f.issues.get(8)!.state = 'closed'; return ''; }
    if (String(args?.[1]).includes('/issues/17/comments')) return decisionComments(args, options);
    return transport(command, args, options);
  });
});

export const args = ['--config', fixtureFile.path, '--role', 'implementer', '--session', 'builder', '--issue', '8'];

export function configured(withResult = true) {
  const settings = verbState.f.config.githubReadiness!;
  settings.decisions = {
    review: { roles: ['reviewer'], criterion: 'REVIEW', marker: 'Inspection', verdicts: { positive: 'approve', negative: 'changes' }, required: 'all', kind: 'agent', guidance: 'code-review', humanHandoff: false },
    acceptance: { roles: ['acceptor', 'business'], criterion: 'ACCEPTANCE', marker: 'Product', verdicts: { positive: 'accept', negative: 'reject' }, required: 'all', kind: 'agent', guidance: 'product', humanHandoff: false },
  };
  verbState.f.config.roles.business = { ...verbState.f.config.roles.acceptor };
  verbState.f.config.topology.actors = { ...verbState.f.config.topology.actors, business: { ...verbState.f.config.topology.actors.acceptor } };
  for (const row of settings.taskDefaults!.outcomes) row.requiredForDelivery = true;
  if (withResult) run('task-impl', { pr: 17, summary: 'Verified candidate for independent decisions' });
  return settings;
}

export const checked = '## Checked\nAC-01: ran the CLI from the PR head; observed the expected output.';

export const decide = (role = 'acceptor', verdict = 'accept', notes = checked) => run('decide', { pr: 17, verdict, notes }, { role, sessionId: role });

function decisionComments(args: Parameters<typeof child.execFileSync>[1], options: Parameters<typeof child.execFileSync>[2]) {
  if (args?.includes('POST')) {
    const inFlight = verbState.f.state().requests.findLast(receipt => receipt.command?.verb === 'review' || receipt.command?.verb === 'decide');
    if (inFlight) expect(inFlight.command).toMatchObject({ finishedAt: null, exit: null });
    verbState.comments.push({ html_url: `https://github.com/maddevsio/i247/pull/17#issuecomment-${verbState.comments.length + 1}`, body: readGithubInput(options, githubBodySchema).body, user: { login: 'blitz-1306' } });
    if (verbState.uncertain === 'comment') throw new Error('Comment outcome uncertain');
  }
  return JSON.stringify(verbState.readback ? verbState.comments : []);

}

export const data = { actors, candidateSha, previousSha, configuration: fixtureData.configuration, nativeCiEvidence: fixtureData.nativeCiEvidence, canonicalState, header: dependencyHeader };

export function deliveryCandidate() {
  run('task-impl', { pr: 17, summary: 'Done' });
  verbState.f.pull.draft = false;
}

export function prepareDeliveryCandidate() {
  run('task-impl', { pr: 17, summary: 'Done' });
  assign(); review();
  verbState.f.pull.draft = false;
}

export function expectCoordinatorDelivery() {
  expect(run('deliver', { pr: 17 }, actors.coordinator)).toMatchObject({ merged: true, closed: true });
}


/** Use the shipped workflow and policies with this fixture's GitHub identity. */
export function useDocumentedConfig(id: string) {
  const f = verbState.f;
  const original = f.config;
  const config = readTrackedConfig(`examples/config/${id}.yaml`);
  const { repository, bodyWriter, ciSource } = original.githubReadiness!;
  Object.assign(config, { id: original.id, root: original.root, state: original.state });
  Object.assign(config.githubReadiness!, { repository, bodyWriter, ciSource, testFixture: true });
  f.config = config;
  const state = canonicalState();
  state.assignment = null;
  state.binding = null;
  f.setState(state);
  f.native.catalog.field.options.push({ id: 'critical', name: 'Critical' });
  for (const [number, issue] of f.issues) {
    Object.assign(issue, { node_id: `issue-${number}` });
    if (config.tasks.driver === 'labels') issue.labels.push({ name: 'type:Task' });
  }
  const transport = vi.mocked(child.execFileSync).getMockImplementation()!;
  vi.mocked(child.execFileSync).mockImplementation((command, args, options) => {
    const endpoint = String(args?.[1]);
    if (endpoint.includes('/issues?state=all&')) return JSON.stringify([...f.issues.values()]);
    if (endpoint.includes('/issues?state=open&')) return JSON.stringify([...f.issues.values()].filter(issue => issue.state === 'open'));
    return transport(command, args, options);
  });
  const github = graph.githubGraphqlRequest;
  vi.spyOn(graph, 'githubGraphqlRequest').mockImplementation((query, variables, headers) => {
    if (query.includes('label(name:$label)')) {
      return { repository: { label: { id: 'needs-update' }, pullRequests: { nodes: [], pageInfo: { hasNextPage: false } } } };
    }
    if (!query.includes('timelineItems(last:25')) return github(query, variables, headers);
    return { repository: { issue: { body: f.issues.get(8)!.body, state: 'OPEN', lastEditedAt: null,
      timelineItems: { pageInfo: { hasPreviousPage: false, startCursor: null }, nodes: [{
        __typename: 'LabeledEvent', createdAt: state.updatedAt, label: { name: config.policy.taskReadyLabel },
        actor: { login: config.githubReadiness!.trustedApprovers![0] },
      }] },
    } } };
  });
  return f;
}
