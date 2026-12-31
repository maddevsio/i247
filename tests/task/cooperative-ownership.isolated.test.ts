import { applyOperational } from '../../src/config/operational-values.js';
import { admitCiDispatch, cancelPriorityRuns } from '../../src/ci/priority.js';
import { retryDisplacedRuns } from '../../src/ci/priority-retry.js';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { z } from 'zod';
import { expect, it, vi } from 'vitest';
import { resolveLabelConfiguration } from '../../src/config/cooperative-labels.js';
import { configuredLabels } from '../../src/bootstrap/config-labels.js';
import { parseConfig } from '../../src/config/config.js';
import { cooperativeOwners, publishScopedAdmission, requireIssueOwnership, syncCooperativeMarkers } from '../../src/task/cooperative-ownership.js';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));

const fixtureSchema = z.looseObject({ policy: z.record(z.string(), z.unknown()).optional() });
const postSchema = z.object({ labels: z.array(z.string()) });

function owner(prefix?: string, policy: Record<string, string> = {}) {
  const fixture = fixtureSchema.parse(parse(readFileSync(new URL('../fixtures/factory.yaml', import.meta.url), 'utf8')));
  return parseConfig({ ...fixture, root: process.cwd(), tasks: { driver: 'labels' }, policy: { ...fixture.policy, ...policy, labelPrefix: prefix } });
}

it('resolves two namespaces independently and retains omitted-prefix names', () => {
  const alpha = owner('Alpha:');
  const beta = owner('beta:');
  const previous = owner();
  const logical = previous.policy.taskReadyLabel;
  expect(alpha.policy.taskReadyLabel).toBe('Alpha:' + logical);
  expect(resolveLabelConfiguration({ ...previous.policy, labelPrefix: 'Alpha:' }, undefined, previous.tasks, previous.priorities)).toMatchObject({
    policy: { taskReadyLabel: 'Alpha:' + logical }, readiness: undefined,
  });
  expect(beta.policy.taskReadyLabel).toBe('beta:' + logical);
  expect(configuredLabels(alpha).has('Alpha:i247-active')).toBe(true);
  expect(configuredLabels(beta).has('beta:i247-managed')).toBe(true);
  expect(configuredLabels(previous).has('needs-analysis')).toBe(true);
  expect(applyOperational(alpha, alpha.id, { 'capacity.github.reserve': 100 }).policy.taskReadyLabel).toBe('Alpha:' + logical);
  expect(() => owner('alpha:extra:')).toThrow();
  expect(() => owner('a'.repeat(50) + ':')).toThrow();
});

it('keeps custom suffixes literal and refuses collisions on effective names', () => {
  expect(owner(undefined, { taskReadyLabel: 'i247:ready' }).policy.taskReadyLabel).toBe('i247:ready');
  expect(owner('alpha:', { taskReadyLabel: 'i247:ready' }).policy.taskReadyLabel).toBe('alpha:i247:ready');
  expect(() => owner('alpha:', { taskReadyLabel: 'I247-ACTIVE' })).toThrow('Conflicting effective label');
  expect(owner('alpha:', { taskReadyLabel: 'r'.repeat(44) }).policy.taskReadyLabel).toHaveLength(50);
  expect(() => owner('alpha:', { taskReadyLabel: 'r'.repeat(45) })).toThrow('Invalid effective label');
});

it('detects later-page peer routing and ignores unrelated or field labels', () => {
  const { alpha, beta, repository } = ownerPair();
  const first = [{ name: alpha.policy.taskReadyLabel }, ...Array.from({ length: 99 }, (_, index) => ({ name: 'customer-' + index }))];
  const read = vi.mocked(execFileSync).mockReset();
  read.mockImplementation((_program, args) => JSON.stringify(String(args![1]).endsWith('page=1') ? first : [{ name: beta.policy.taskReadyLabel.toUpperCase() }]));
  expect(cooperativeOwners(alpha.policy, [{ name: 'alpha:type:Bug' }, { name: 'alpha:customer' }])).toEqual([]);
  expect(cooperativeOwners(owner().policy, [{ name: 'alpha:ready' }])).toEqual([]);
  expect(() => requireIssueOwnership(alpha.policy, repository, 11)).toThrow('alpha:, beta:');
  expect(() => requireIssueOwnership(beta.policy, repository, 11)).toThrow('alpha:, beta:');
  expectReadOnly(4);
  read.mockReset().mockImplementationOnce(() => JSON.stringify(first)).mockImplementationOnce(() => { throw new Error('fixture later page unavailable'); });
  expect(() => requireIssueOwnership(alpha.policy, repository, 11)).toThrow('Cannot verify complete ownership labels');
  expectReadOnly(2);
  read.mockReset().mockReturnValue('[]');
  expect(() => requireIssueOwnership(alpha.policy, repository, 11)).toThrow('no routing owner');
});

it('retains routing through marker changes and rejects peer writes until explicit handoff', () => {
  const { alpha, beta, repository } = ownerPair();
  const labels = new Set([alpha.policy.taskReadyLabel, 'customer']);
  const writes: string[] = [];
  vi.mocked(execFileSync).mockReset().mockImplementation((_program, args, options) => {
    const endpoint = String(args![1]);
    if (args!.includes('DELETE')) {
      const name = decodeURIComponent(endpoint.split('/').at(-1)!);
      writes.push(name);
      labels.delete(name);
    } else if (args!.includes('POST')) {
      const added = postSchema.parse(JSON.parse(String((options as { input: string }).input))).labels;
      writes.push(...added);
      for (const name of added) labels.add(name);
      labels.add('concurrent-user-label');
    } else if (args!.includes('--jq')) {
      return ['alpha:i247-managed', 'alpha:i247-active', alpha.policy.taskWaitingLabel].map(name => JSON.stringify({ name })).join('\n');
    }
    return JSON.stringify([...labels].map(name => ({ name })));
  });
  syncCooperativeMarkers(alpha.policy, repository, 11, true);
  syncCooperativeMarkers(alpha.policy, repository, 11, true);
  const read = vi.mocked(execFileSync);
  read.mockReturnValueOnce(JSON.stringify([...labels].map(name => ({ name }))));
  read.mockReturnValueOnce(JSON.stringify([{ name: alpha.policy.taskReadyLabel }, { name: 'alpha:i247-active' }]));
  expect(() => syncCooperativeMarkers(alpha.policy, repository, 11, true)).toThrow('routing marker readback mismatch');
  expect(() => syncCooperativeMarkers(beta.policy, repository, 11, true)).toThrow('alpha:');
  expect(writes).toEqual(['alpha:i247-managed', 'alpha:i247-active']);
  syncCooperativeMarkers(alpha.policy, repository, 11, false);
  expect(labels).toEqual(new Set([alpha.policy.taskReadyLabel, 'customer', 'alpha:i247-managed', 'concurrent-user-label']));
  publishScopedAdmission(alpha.policy, repository, 11, [alpha.policy.taskWaitingLabel, 'customer']);
  expect(labels.has(alpha.policy.taskWaitingLabel)).toBe(true);
  expect(labels.has(alpha.policy.taskReadyLabel)).toBe(false);
  expect(labels.has('concurrent-user-label')).toBe(true);
  const beforeRepeat = writes.length;
  publishScopedAdmission(alpha.policy, repository, 11, [alpha.policy.taskWaitingLabel]);
  expect(writes).toHaveLength(beforeRepeat);
  labels.delete(alpha.policy.taskWaitingLabel);
  labels.delete('alpha:i247-managed');
  labels.add(beta.policy.taskReadyLabel);
  expect(requireIssueOwnership(beta.policy, repository, 11)).toHaveLength(3);
  expect(() => requireIssueOwnership(alpha.policy, repository, 11)).toThrow('beta:');
});

it('preserves repository-wide CI occupancy without displacing or retrying a peer run', () => {
  const alpha = owner('alpha:');
  alpha.ci.precedence = 'cancel-when-saturated';
  alpha.ci.runners = 1;
  vi.mocked(execFileSync).mockReset().mockImplementation((_program, args) => {
    const queued = String(args![1]).includes('status=queued');
    return JSON.stringify(queued ? { total_count: 1, workflow_runs: [{ id: 31, status: 'queued' }] } : { total_count: 0, workflow_runs: [] });
  });
  expect(admitCiDispatch(alpha, alpha.id, 21, 'candidate')).toBe(true);
  cancelPriorityRuns(alpha, 21, 'a'.repeat(40), 'candidate');
  retryDisplacedRuns(alpha, 'a'.repeat(40));
  expectReadOnly(2);
});

function expectReadOnly(count: number) {
  const { calls } = vi.mocked(execFileSync).mock;
  expect(calls).toHaveLength(count);
  expect(calls.every(([, args]) => !args!.includes('--method'))).toBe(true);
}


function ownerPair() {
  const alpha = owner('alpha:');
  return { alpha, beta: owner('beta:'), repository: alpha.githubReadiness!.repository };
}
