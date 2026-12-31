import { readTrackedConfig } from '../../src/config/tracked-config.js';
import { refreshOtherPrStateLabels } from '../../src/pr/base-labels.js';
import { writePrStateLabel } from '../../src/pr/state-label.js';
import { readinessForIssue } from '../../src/pr/observation.js';
import { githubLabelsInputSchema, readGithubInput } from '../fixtures/input/github-request.js';
import { refreshPullList, seedScopedPrAssociation } from '../fixtures/delivery/scoped-pr-association.js';
import { expect, it, vi } from 'vitest';
import * as ci from '../../src/ci/ci.js';
import * as artifacts from '../../src/publication/github-merge-result.js';
import { dispatchCi } from '../../src/ci/queue-ci.js';
import { resolveLabelConfiguration } from '../../src/config/cooperative-labels.js';
import * as native from '../../src/github/native.js';
import { requireCooperativePr } from '../../src/pr/cooperative-pr.js';
import { candidateSha, nativeCiEvidence } from '../fixtures/fixture.js';
import { githubFixture } from '../fixtures/github-fixture.js';

it('guards explicit PR and CI dispatch selectors with live route and local current-cycle evidence', () => {
  const f = githubFixture('test-spy');
  const config = f.config;
  config.githubReadiness!.stateLabels = readTrackedConfig('tests/fixtures/factory.yaml').githubReadiness!.stateLabels;
  const labels = resolveLabelConfiguration({ ...config.policy, labelPrefix: 'alpha:' }, config.githubReadiness, config.tasks, config.priorities);
  config.policy = labels.policy;
  config.githubReadiness = labels.readiness;
  const issue = f.issues.get(8)!;
  issue.labels = ['alpha:ready', 'alpha:i247-active'].map(name => ({ name }));
  const respond = vi.mocked(native.githubNativeExec).getMockImplementation()!;
  vi.mocked(native.githubNativeExec).mockImplementation((command, args, options) => {
    if (String(args?.[1]).includes('/issues/8/labels?')) return JSON.stringify(issue.labels);
    const scoped = refreshTransport(f, args, options);
    if (scoped !== undefined) return scoped;
    return respond(command, args, options);
  });
  Object.assign(f.pull, { body: null });
  expect(() => requireCooperativePr(config, 17, 8)).toThrow('exactly one owning issue');
  f.pull.body = 'Closes #8\nCloses #11';
  expect(() => requireCooperativePr(config, 17, 8)).toThrow('exactly one owning issue');
  f.pull.body = 'Closes #8';
  expect(() => requireCooperativePr(config, 17, 8)).toThrow('local PR creation or publication evidence');
  expect(() => requireCooperativePr(config, 17, 11)).toThrow('exactly one owning issue');
  seedScopedPrAssociation(f);
  expect(() => requireCooperativePr(config, 17, 8)).not.toThrow();
  verifyScopedRefresh(f);
  verifyScopedStaleDispatch(f);
  const contract = readinessForIssue({ ...config.githubReadiness!, policy: config.policy }, 8);
  expect(() => writePrStateLabel(contract, 17, { ...contract.stateLabels!['needs-update'], labels: [], drift: true })).toThrow('require the configured installation');
  issue.labels = [{ name: 'alpha:ready' }];
  expect(() => requireCooperativePr(config, 17, 8)).toThrow('missing its active routing marker');
  issue.labels.push({ name: 'alpha:i247-active' });
  const delivered = f.state();
  delivered.delivery = { pr: 17, sha: candidateSha, at: delivered.updatedAt };
  f.setState(delivered);
  issue.labels = [{ name: 'alpha:i247-managed' }];
  expect(() => requireCooperativePr(config, 17, 8)).not.toThrow();
  issue.labels.push({ name: 'alpha:i247-active' });
  f.clearFacts(8);
  expect(() => requireCooperativePr(config, 17, 8)).toThrow('requires active local assignment evidence');
  issue.labels.push({ name: 'beta:ready' });
  expect(() => dispatchCi(config, config.id, 17, candidateSha, f.pull.head.ref, nativeCiEvidence())).toThrow('alpha:, beta:');
  expect(f.calls.every(call => !call.patch)).toBe(true);
});


function verifyScopedRefresh(f: ReturnType<typeof githubFixture>) {
  const state = f.state();
  state.requests = [{ id: 'published', digest: 'b'.repeat(64), publication: {
    pr: 17, sha: candidateSha, workCycle: state.assignment!.workCycle + 1, status: 'published', error: null,
  } }];
  f.setState(state);
  expect(() => requireCooperativePr(f.config, 17, 8)).toThrow('evidence for this work cycle');
  state.requests[0].publication!.workCycle = state.assignment!.workCycle;
  f.setState(state);
  f.pull.labels = [{ name: 'alpha:state:in-review' }, { name: 'beta:state:in-review' }, { name: 'customer' }];
  const { policy, githubReadiness } = f.config;
  const settings = readinessForIssue({ ...githubReadiness!, installation: f.config, policy }, 8);
  refreshOtherPrStateLabels(settings, 21, 'main');
  const label = settings.stateLabels!['needs-update'];
  expect(f.pull.labels.map(item => item.name)).toEqual(['beta:state:in-review', 'customer', label.name]);
  const explicitLabel = { ...label, drift: true, labels: [] };
  writePrStateLabel(settings, 17, explicitLabel);
  const withoutStateLabels = readinessForIssue({ ...githubReadiness!, installation: f.config, policy, stateLabels: undefined }, 8);
  writePrStateLabel(withoutStateLabels, 17, explicitLabel);
  expect(f.pull.labels.filter(item => item.name === label.name)).toHaveLength(1);
}

function refreshTransport(f: ReturnType<typeof githubFixture>, args: readonly string[] | undefined, options: Parameters<typeof native.githubNativeExec>[2]) {
  if (args?.[1] === 'graphql') return refreshPullList(17, f.issues.get(8)!);
  const endpoint = String(args?.[1]);
  if (args?.includes('--jq')) return JSON.stringify(f.config.githubReadiness!.stateLabels!['needs-update']);
  if (!endpoint.includes('/issues/17/labels')) return;
  if (args?.includes('POST')) f.pull.labels.push(...readGithubInput(options, githubLabelsInputSchema).labels.map(name => ({ name })));
  if (args?.includes('DELETE')) f.pull.labels = f.pull.labels.filter(label => label.name !== decodeURIComponent(endpoint.split('/').at(-1)!));
  return JSON.stringify(f.pull.labels);
}

function verifyScopedStaleDispatch(f: ReturnType<typeof githubFixture>) {
  const green = nativeCiEvidence();
  const base = 'b'.repeat(40);
  const current = vi.spyOn(ci, 'ciSnapshot').mockReturnValue(green);
  const publish = vi.spyOn(artifacts, 'publishGithubMerge').mockReturnValue('c'.repeat(40));
  const cleanup = vi.spyOn(artifacts, 'cleanupGithubMerges').mockImplementation(() => {});
  try {
    const stale = { ...green, status: 'stale' as const, reason: 'merge_result_base_stale', base_sha: base };
    expect(dispatchCi(f.config, f.config.id, 17, candidateSha, f.pull.head.ref, stale)).toBe(green);
    const tuple = { pr: 17, head: candidateSha, base };
    expect(publish).toHaveBeenCalledWith(f.config, tuple);
    expect(cleanup).toHaveBeenCalledWith(green.repository, tuple, 17);
  } finally {
    current.mockRestore();
    publish.mockRestore();
    cleanup.mockRestore();
  }
}
