import { expect, it, vi } from 'vitest';
vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
import { migrationDriftCase } from './metadata-drift-fixture.js';
import { setNativePriority } from './native-fixture.js';

type Scenario = Parameters<Parameters<typeof migrationDriftCase>[0]>[0];
const drift = {
  identity: (s: Scenario) => { s.root.id = 'changed-id'; },
  priority: (s: Scenario) => setNativePriority(s.root, 'Low'),
  type: (s: Scenario) => { s.root.issueType = { id: 'bug', name: 'Bug' }; },
  parent: (s: Scenario) => { s.root.parent = null; },
  prerequisite: (s: Scenario) => { s.root.blockedBy.nodes = []; },
  dependent: (s: Scenario) => { s.root.blocking.nodes = []; },
  extra: (s: Scenario) => { s.root.blockedBy.nodes.push(s.extra); },
};

it.each(Object.keys(drift) as (keyof typeof drift)[])('refuses matching native %s drift before any writes or source cleanup', field => migrationDriftCase(s => {
  const manifest = s.plan();
  expect(manifest.operations).toEqual([]);
  expect(manifest.native.issues.find(issue => issue.before.id === s.root.id)!.before).toEqual(manifest.native.issues[0].after);
  drift[field](s);
  expect(() => s.execute(manifest)).toThrow('approved native facts drifted');
  expect(s.source.body).toBe(s.body);
  expect(s.source.labels.nodes).toEqual([{ id: 'old-high', name: 'priority:high' }]);
  expect(s.process.calls.every(call => call.query.startsWith('query'))).toBe(true);
}));

it.each(Object.keys(drift) as (keyof typeof drift)[])('revalidates matching native %s on a completed journal', field => migrationDriftCase(s => {
  const manifest = s.plan(); s.execute(manifest);
  const written = s.process.calls.filter(call => call.query.startsWith('mutation')).length;
  drift[field](s);
  expect(() => s.execute(manifest)).toThrow('approved native facts drifted');
  expect(s.source.body).not.toContain('| Parent |');
  expect(s.process.calls.filter(call => call.query.startsWith('mutation'))).toHaveLength(written);
}));

it('refuses no-op scalar drift during a planned write before cleanup, then resumes observed approved progress', () => migrationDriftCase(s => {
  s.root.issueType = null;
  const manifest = s.plan();
  s.afterMutation.mockImplementation(cleanup => { if (!cleanup) setNativePriority(s.root, 'Low'); });
  expect(() => s.execute(manifest)).toThrow('approved native facts drifted');
  expect(s.root.issueType).toMatchObject({ id: 'task', name: 'Task' });
  expect(s.source.body).toBe(s.body);
  s.afterMutation.mockReset(); setNativePriority(s.root, 'High');
  s.execute(manifest);
  expect(s.source.body).not.toContain('| Parent |');
  expect(s.process.calls.filter(call => call.query.includes('issueTypeId:'))).toHaveLength(1);
}));

it('checks native facts again after cleanup and refuses completed rollback drift', () => migrationDriftCase(s => {
  const manifest = s.plan();
  s.afterMutation.mockImplementation(() => setNativePriority(s.root, 'Low'));
  expect(() => s.execute(manifest)).toThrow('approved native facts drifted');
  s.afterMutation.mockReset(); setNativePriority(s.root, 'High'); s.execute(manifest);
  s.execute(manifest, true);
  expect(s.source.body).toBe(s.body);
  drift.prerequisite(s);
  expect(() => s.execute(manifest, true)).toThrow('approved native facts drifted');
}));

it('observes planned native additions on retry and reverses only those additions', () => migrationDriftCase(s => {
  setNativePriority(s.root, null); s.root.parent = null;
  s.root.blockedBy.nodes = []; s.prerequisite.blocking.nodes = [];
  s.root.blocking.nodes = []; s.dependent.blockedBy.nodes = [];
  const manifest = s.plan();
  setNativePriority(s.root, 'High');
  s.execute(manifest);
  expect(s.root.parent).toMatchObject({ id: s.parent.id });
  expect(s.root.blockedBy.nodes.map(peer => peer.id)).toEqual([s.prerequisite.id]);
  s.execute(manifest, true);
  expect(s.root.parent).toBeNull();
  expect(s.root.blockedBy.nodes).toEqual([]);
  expect(s.root.issueFieldValues.nodes).toEqual([]);
}));
