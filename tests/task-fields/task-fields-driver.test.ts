import { vi, it, expect } from 'vitest';
vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
import { taskFieldsDriver } from '../../src/task-fields/task-fields-driver.js';
import { parseConfig } from '../../src/config/config.js';
import { configuration } from '../fixtures/config-fixture.js';
import * as fixtures from '../fixtures/native-fixture.js';
import { nativeGithubFixture } from '../fixtures/native-github-fixture.js';

it('defaults task fields to native and accepts the labels driver', () => {
  const config = configuration();
  const { tasks: _tasks, ...project } = config.projects.example;
  expect(_tasks.driver).toBe('native');
  const input = { ...config, projects: { example: project } };
  expect(parseConfig(input).projects.example.tasks.driver).toBe('native');
  expect(parseConfig({ ...config, projects: { example: { ...project, tasks: {} } } }).projects.example.tasks.driver).toBe('native');
  expect(parseConfig({ ...config, projects: { example: { ...project, tasks: { driver: 'labels' } } } }).projects.example.tasks.driver).toBe('labels');
});

it('reads, plans and publishes metadata through the selected driver with native retry semantics', () => {
  const project = configuration().projects.example;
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
});
