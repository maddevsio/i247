import { expect, it, vi } from 'vitest';
vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
import { migrationGraph, resolveNativeReference } from '../src/metadata-graph.js';
import { nativeFixture, nativeProcess, nativeRate } from './native-fixture.js';
import { priorityOptions } from '../src/native-priority.js';

it('follows native cross-repository prerequisite ancestry before validating a new edge', () => {
  const first = nativeFixture();
  const other = { ...nativeFixture(2), url: 'https://github.com/another/repo/issues/2' };
  first.blockedBy.nodes = [other];
  other.parent = nativeFixture(3);
  const process = nativeProcess((_query, variables) => ({ repository: { issue: variables.owner === 'another' ? other : { ...nativeFixture(3), parent: null } }, rateLimit: nativeRate }));
  expect(migrationGraph([first], [])).toHaveLength(3);
  expect(process.calls[0].variables.owner).toBe('another');
  expect(() => migrationGraph([first], [{ kind: 'dependency', issue: other.id, from: null, to: first.id }])).toThrow('cycle');
  expect(() => resolveNativeReference({ ...other, url: 'https://invalid.test/issues/2' })).toThrow('URL invalid');
  process.execute.mockReturnValue(JSON.stringify({ data: { repository: { issue: { ...other, id: 'wrong' } }, rateLimit: nativeRate } }));
  expect(() => resolveNativeReference(other)).toThrow('identity mismatch');
});

it('detects parent cycles separately and retains diamond graphs without duplicate visits', () => {
  const first = nativeFixture(); const second = nativeFixture(2); const third = nativeFixture(3);
  first.parent = second; third.parent = second;
  expect(migrationGraph([first, second, third], [])).toHaveLength(3);
  expect(() => migrationGraph([first, second], [{ kind: 'parent', issue: second.id, from: null, to: first.id }])).toThrow('cycle');
});

it('maps config names to native options and refuses absent or colliding custom mappings', () => {
  expect(priorityOptions(['critical', { name: 'high' }, { name: 'custom', option: 'Custom' }])).toEqual({ critical: 'Urgent', high: 'High', custom: 'Custom' });
  expect(() => priorityOptions(['unknown'])).toThrow('native option mapping');
  expect(() => priorityOptions([{ name: 'unknown' }])).toThrow('native option mapping');
  expect(() => priorityOptions([{ name: 'one', option: 'High' }, { name: 'two', option: 'High' }])).toThrow('must be unique');
});
