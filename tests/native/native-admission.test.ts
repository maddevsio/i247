import { expect, it, vi } from 'vitest';
vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
import { requireNativeDependencies, observeDeliveryAdmission } from '../../src/native/native-admission.js';
import { configuration } from '../fixtures/fixture.js';
import { nativeFixture, nativeProcess, nativeRate } from '../fixtures/native-fixture.js';

it('blocks new open prerequisites independently of the unchanged body requirements hash', () => {
  const issue = nativeFixture();
  expect(() => requireNativeDependencies(issue)).toThrow('Native issue type missing');
  issue.issueType = { id: 'task', name: 'Task' };
  issue.blockedBy.nodes = [nativeFixture(2)];
  expect(() => requireNativeDependencies(issue)).toThrow('https://github.com/org/repo/issues/2');
  const project = configuration().projects.example;
  project.githubReadiness!.repository = 'org/repo';
  nativeProcess(() => ({ repository: { issue }, rateLimit: nativeRate }));
  expect(() => observeDeliveryAdmission(project, 1)).toThrow('Open native dependencies');
  issue.blockedBy.nodes[0].state = 'CLOSED';
  expect(observeDeliveryAdmission(project, 1)).toBeNull();
  issue.state = 'CLOSED'; issue.issueType = null; issue.blockedBy.nodes[0].state = 'OPEN';
  expect(() => requireNativeDependencies(issue)).toThrow('Only open native tasks');
  expect(observeDeliveryAdmission(project, 1)).toBeNull();
});
