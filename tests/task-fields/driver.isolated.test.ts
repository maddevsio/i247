import { execFileSync } from 'node:child_process';
import { vi, it, expect } from 'vitest';
vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
import { taskFieldsDriver } from '../../src/task-fields/driver.js';
import { parseConfig } from '../../src/config/config.js';
import { configuration } from '../fixtures/config-fixture.js';
import * as fixtures from '../fixtures/native-fixture.js';
import { nativeGithubFixture } from '../fixtures/native-github-fixture.js';

it('defaults task fields to native and accepts the labels driver', () => {
  const config = configuration();
  const { tasks: _tasks, ...project } = config;
  expect(_tasks.driver).toBe('native');
  const input = { ...config,  ...project , id: "example"};
  expect(parseConfig(input).tasks.driver).toBe('native');
  expect(parseConfig({ ...config,  ...{ ...project, tasks: {} } , id: "example"}).tasks.driver).toBe('native');
  expect(parseConfig({ ...config,  ...{ ...project, tasks: { driver: 'labels' } } , id: "example"}).tasks.driver).toBe('labels');
});

it('reads, plans and publishes metadata through the selected driver with native retry semantics', () => {
  const project = configuration();
  const fields = taskFieldsDriver(project.tasks.driver);
  const server = nativeGithubFixture('org/repo');
  server.add(1);
  const peer = server.add(2);
  peer.state = 'CLOSED';
  const transport = fixtures.nativeProcess(server.respond);
  const current = taskFieldsDriver().readIssue('org/repo', 1);
  const catalog = fields.catalog('org/repo');
  const operations = fields.plan(current, { priority: 'High', blockedBy: [peer] }, catalog);
  fields.publishBatch({ ...fixtures.nativePlanFixture(operations), targets: { 'issue-1': { repository: 'org/repo', number: 1 } } });
  const observed = fields.readIssue('org/repo', 1);
  expect(fields.priority(observed)).toBe('High');
  expect(fields.requireDependencies(observed).items).toEqual([
    { number: 2, state: 'closed', reference: peer.url, satisfied: true },
  ]);
  const mutations = () => transport.calls.filter(call => call.query.startsWith('mutation')).length;
  expect(mutations()).toBe(2);
  fields.publishBatch(fixtures.nativePlanFixture(operations));
  expect(mutations()).toBe(2);

  const scoped = parseConfig({ ...project, policy: { ...project.policy, labelPrefix: 'alpha:' } });
  const scopedFields = taskFieldsDriver({ tasks: scoped.tasks, installation: scoped });
  const respond = vi.mocked(execFileSync).getMockImplementation()!;
  vi.mocked(execFileSync).mockImplementation((command, args, options) => {
    const target = /issues\/(\d+)\/labels\?/.exec(String(args?.[1]));
    if (target) return JSON.stringify([{ name: target[1] === '1' ? 'alpha:ready' : 'beta:ready' }]);
    return respond(command, args, options);
  });
  const targets = { 'issue-1': { repository: 'org/repo', number: 1 }, 'issue-2': { repository: 'org/repo', number: 2 } };
  const remove = scopedFields.plan(observed, { blockedBy: [] }, catalog);
  expect(() => scopedFields.publishBatch({ ...fixtures.nativePlanFixture(remove), targets })).toThrow('routing owners beta:');
  const change = scopedFields.plan(observed, { priority: 'Low' }, catalog);
  scopedFields.publishBatch({ ...fixtures.nativePlanFixture(change), targets });
  expect(scopedFields.priority(scopedFields.readIssue('org/repo', 1))).toBe('Low');
  expect(mutations()).toBe(3);
});
