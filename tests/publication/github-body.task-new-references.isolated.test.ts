import { z } from 'zod';
import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import { scenario, source } from '../fixtures/task-new-fixture.js';
import * as files from 'node:fs';
import { expect, it } from 'vitest';
import { readBodyState } from '../../src/publication/github-body.js';
import { githubBodySchema, readGithubInput } from '../fixtures/input/github-request.js';


it('recovers an issue created before an uncertain POST response by the existing digest', async () => {
  const s = scenario();
  const transport = s.gh.getMockImplementation()!;
  let created: { number: number; html_url: string; title: string; body: string } | undefined;
  s.gh.mockImplementation((cmd, args, options) => {
    if (args!.includes('--paginate')) return [{ title: 'Other', body: '' }, { title: 'New task', body: '', html_url: 'https://github.com/maddevsio/i247/issues/91' }, ...(created ? [created] : [])].map(issue => JSON.stringify(issue)).join('\n') + '\n';
    const result = transport(cmd, args, options);
    if ((args!.includes('POST') && !args!.includes('graphql'))) {
      created = { ...createdIssue.parse(JSON.parse(String(result))), title: 'New task' };
      throw new Error('POST response lost');
    }
    return result;
  });
  expect(() => s.run()).toThrow('POST response lost');
  const digest = readBodyState(created!.body, created!.html_url)!.requests[0].digest;
  await s.run();
  expect(s.gh.mock.calls.filter(call => (call[1]!.includes('POST') && !call[1]!.includes('graphql')))).toHaveLength(1);
  const patch = s.gh.mock.calls.find(call => call[1]!.includes('PATCH'))!;
  const finished = readBodyState(readGithubInput(patch[2], githubBodySchema).body, created!.html_url)!;
  expect(finished.issue).toBe(created!.html_url);
  expect(finished.requests[0]).toMatchObject({ digest, command: { issue: 90, exit: 0, finishedAt: asymmetric.any(String) } });
  expect(JSON.parse(s.output[0]) as unknown).toHaveProperty('issue', 90);
});


it('returns the same issue when completion PATCH persisted but its response was lost', async () => {
  const s = scenario();
  const transport = s.gh.getMockImplementation()!;
  let created: Record<string, unknown> | undefined;
  s.gh.mockImplementation((cmd, args, options) => {
    if (args!.includes('--paginate')) return created ? JSON.stringify(created) : '';
    const result = transport(cmd, args, options);
    if ((args!.includes('POST') && !args!.includes('graphql'))) created = { ...createdIssue.parse(JSON.parse(String(result))), title: 'New task' };
    if (args!.includes('PATCH')) {
      created!.body = readGithubInput(options, githubBodySchema).body;
      throw new Error('Completion response lost');
    }
    return result;
  });
  expect(() => s.run()).toThrow('Completion response lost');
  expect(readBodyState(String(created!.body), String(created!.html_url))!.requests[0].command).toMatchObject({ issue: 90, finishedAt: asymmetric.any(String), exit: 0 });
  await s.run();
  expect(JSON.parse(s.output[0]) as unknown).toHaveProperty('issue', 90);
  expect(s.gh.mock.calls.filter(call => (call[1]!.includes('POST') && !call[1]!.includes('graphql')))).toHaveLength(1);
  expect(s.gh.mock.calls.filter(call => call[1]!.includes('PATCH'))).toHaveLength(1);
});


it('uses configured task labels and input byte limits before creation', async () => {
  const s = scenario();
  Object.assign(s.config.policy, { taskReadyLabel: 'custom-ready', taskWaitingLabel: 'custom-wait', taskBacklogLabel: 'custom-backlog' });
  files.writeFileSync(s.configPath, JSON.stringify(s.config));
  await s.run(['--dry-run']);
  expect(JSON.parse(s.output.at(-1)!)).toMatchObject({ label: 'custom-ready' });
  await s.run(['--dry-run', '--state', 'backlog']);
  expect(JSON.parse(s.output.at(-1)!)).toMatchObject({ label: 'custom-backlog' });
  s.native.issues.get(2)!.state = 'OPEN';
  await s.run(['--dry-run', '--depends', '#2']);
  expect(JSON.parse(s.output.at(-1)!)).toMatchObject({ label: 'custom-wait' });
  s.config.policy.taskInputBytes = Buffer.byteLength(source.trim()) - 1;
  files.writeFileSync(s.configPath, JSON.stringify(s.config)); s.gh.mockClear();
  expect(() => s.run(['--dry-run'])).toThrow('Task input exceeds');
  expect(s.gh).not.toHaveBeenCalled();
});


it('adds a validated Found in reference without changing dependency readiness', async () => {
  const s = scenario();
  await s.run(['--found-in', '#2', '--dry-run'], s.textArgs);
  expect(s.output[0]).toContain('Found in: #2');
  expect(s.output[0]).toContain('labels: ready');
  expect(s.gh.mock.calls.every(call => call[1]!.includes('graphql'))).toBe(true);
  expect(() => s.run(['--found-in', '#1,#2'])).toThrow('one finding');
});


it('validates configured priorities before observation and creates one selected label', async () => {
  const s = scenario();
  s.config.priorities = [{ name: 'urgent', option: 'Urgent' }, 'medium'];
  s.config.policy.taskReadyLabel = 'Ready';
  files.writeFileSync(s.configPath, JSON.stringify(s.config));
  expect(() => s.run(['--priority', 'high'])).toThrow('PRIORITY must be one of: urgent, medium');
  expect(s.gh).not.toHaveBeenCalled();
  await s.run(['--dry-run', '--priority', 'urgent'], s.textArgs);
  expect(s.output[0]).toContain('Urgent');
  await s.run(['--priority', 'medium']);
  const post = s.gh.mock.calls.find(call => (call[1]!.includes('POST') && !call[1]!.includes('graphql')))!;
  expect(JSON.parse(String((post[2] as { input: string }).input)) as unknown).toHaveProperty('labels', ['waiting']);
});


it.each([undefined, 'auto', 'ready'])('refuses missing priority in state %s before any GitHub call', state => {
  const s = scenario();
  s.config.priorities = [{ name: 'urgent', option: 'Urgent' }, 'medium'];
  files.writeFileSync(s.configPath, JSON.stringify(s.config));
  for (const dryRun of [false, true]) {
    expect(() => s.own({ priority: undefined, ...(state ? { state } : {}), 'dry-run': dryRun })).toThrow(/^PRIORITY must be one of: urgent, medium$/);
  }
  expect(s.gh).not.toHaveBeenCalled();
  expect(s.output).toEqual([]);
});


it('creates backlog without a priority label and accepts explicit ready priority', () => {
  const s = scenario();
  s.own({ state: 'backlog', priority: undefined });
  const post = s.gh.mock.calls.find(call => (call[1]!.includes('POST') && !call[1]!.includes('graphql')))!;
  expect(JSON.parse(String((post[2] as { input: string }).input)) as unknown).toHaveProperty('labels', ['backlog']);
  s.own({ state: 'ready', priority: 'medium', 'dry-run': true });
  expect(JSON.parse(s.output[1]) as unknown).toHaveProperty('label', 'ready');
});

const createdIssue = z.looseObject({ number: z.int(), html_url: z.string(), body: z.string() });
