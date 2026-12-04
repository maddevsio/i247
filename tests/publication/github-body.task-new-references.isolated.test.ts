import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import { scenario, source } from '../fixtures/task-new-fixture.js';
import * as files from 'node:fs';
import { expect, it } from 'vitest';


function loseResponse(method: 'POST' | 'PATCH', message: string) {
  const s = scenario();
  const transport = s.gh.getMockImplementation()!;
  s.gh.mockImplementation((cmd, args, options) => {
    const result = transport(cmd, args, options);
    if (args?.includes(method) && !args.includes('graphql')) throw new Error(message);
    return result;
  });
  return { s, restore: () => s.gh.mockImplementation(transport) };
}

it('refuses to adopt an Issue after a lost create response without a proven number', () => {
  const { s } = loseResponse('POST', 'POST response lost');
  expect(() => s.run()).toThrow('POST response lost');
  const original = s.description();
  expect(() => s.run()).toThrow('No duplicate POST attempted');
  expect(s.issuePosts()).toHaveLength(1);
  expect(s.gh.mock.calls.some(call => call[1]?.includes('--paginate'))).toBe(false);
  expect(s.facts()).toBeNull();
  expect(s.description()).toBe(original);
});

it('returns the same Issue after the admission label took effect and the PATCH response was lost', async () => {
  const { s, restore } = loseResponse('PATCH', 'Admission label response lost');
  expect(() => s.run()).toThrow('Admission label response lost');
  expect(s.facts()!.requests[0].command).toMatchObject({ issue: 90, finishedAt: null });
  const description = s.description();
  restore();
  await s.run();
  expect(JSON.parse(s.output[0]) as unknown).toHaveProperty('issue', 90);
  expect(s.issuePosts()).toHaveLength(1);
  expect(s.gh.mock.calls.filter(call => call[1]?.includes('PATCH'))).toHaveLength(1);
  expect(s.facts()!.requests[0].command).toMatchObject({ finishedAt: asymmetric.any(String), exit: 0 });
  expect(s.description()).toBe(description);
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
  const [post] = s.issuePosts();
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
  const [post] = s.issuePosts();
  expect(JSON.parse(String((post[2] as { input: string }).input)) as unknown).toHaveProperty('labels', ['backlog']);
  s.own({ state: 'ready', priority: 'medium', 'dry-run': true });
  expect(JSON.parse(s.output[1]) as unknown).toHaveProperty('label', 'ready');
});
