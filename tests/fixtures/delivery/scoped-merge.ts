import { configuredLabels } from '../../../src/bootstrap/config-labels.js';
import { seedScopedPrAssociation } from '../scoped-pr-association.js';
import type { execFileSync } from 'node:child_process';
import type { MockedFunction } from 'vitest';
import { resolveLabelConfiguration } from '../../../src/config/cooperative-labels.js';
import { issueInstallation } from '../github-update/issue-installation.js';
import { githubGraphqlInputSchema, githubLabelsInputSchema, readGithubInput } from '../input/github-request.js';
import { data, run, verbState } from '../task-verb-fixture.js';

export function scopeDeliveryFixture(execute: MockedFunction<typeof execFileSync>) {
  const f = verbState.f;
  const config = f.config;
  const beta = structuredClone(config);
  const peer = resolveLabelConfiguration({ ...beta.policy, labelPrefix: 'beta:' }, beta.githubReadiness, beta.tasks, beta.priorities);
  beta.policy = peer.policy;
  beta.githubReadiness = peer.readiness;
  issueInstallation(beta);
  const resolved = resolveLabelConfiguration({ ...config.policy, labelPrefix: 'alpha:' }, config.githubReadiness, config.tasks, config.priorities);
  config.policy = resolved.policy;
  config.githubReadiness = resolved.readiness;
  f.pull.body += '\nCloses #8';
  f.issues.get(8)!.labels = ['alpha:ready', 'alpha:i247-managed', 'customer'].map(name => ({ name }));
  f.issues.get(11)!.labels = [{ name: 'beta:ready' }];
  const catalog = [...configuredLabels(config).keys()].map(name => JSON.stringify({ name })).join('\n');
  const transport = execute.getMockImplementation()!;
  execute.mockImplementation((command, args, options) => {
    const endpoint = String(args?.[1]);
    if (args?.includes('--jq') && args.some(arg => arg.includes('/labels?'))) return catalog;
    if (endpoint === 'graphql' && readGithubInput(options, githubGraphqlInputSchema).query.includes('closingIssuesReferences')) return peerPullList(f);
    const match = /\/issues\/(8|11|17)\/labels(?:[/?]|$)/.exec(endpoint);
    if (!match) return transport(command, args, options);
    const target = match[1] === '17' ? f.pull : f.issues.get(Number(match[1]))!;
    if (args?.includes('POST')) target.labels.push(...readGithubInput(options, githubLabelsInputSchema).labels.map(name => ({ name })));
    if (args?.includes('DELETE')) target.labels = target.labels.filter(label => label.name !== decodeURIComponent(endpoint.split('/').at(-1)!));
    return JSON.stringify(target.labels);
  });
  const state = f.state();
  state.assignment = null;
  state.binding = null;
  f.setState(state);
  run('task-assign', { targetRole: 'implementer', targetSession: data.actors.implementer.sessionId }, data.actors.coordinator);
  run('task-start');
  seedScopedPrAssociation(f);
  return beta;
}


function peerPullList(f: typeof verbState.f) {
  const issue = f.issues.get(11)!;
  const peer = { id: 'PR22', number: 22, baseRefName: 'main',
    closingIssuesReferences: { nodes: [{ number: issue.number, url: issue.html_url, body: issue.body }] },
    labels: { pageInfo: { hasNextPage: false }, nodes: [] },
  };
  return JSON.stringify({ data: { repository: { label: null, pullRequests: { pageInfo: { hasNextPage: false }, nodes: [peer] } }, rateLimit: { cost: 1 } } });
}
