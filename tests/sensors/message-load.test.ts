import transcript from '../fixtures/sensors/message-load.json' with { type: 'json' };
import { afterEach, expect, it, vi } from 'vitest';
import * as childProcess from 'node:child_process';
vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
import { messageLoad, messageLoadIncoming, type MessageIntents } from '../../src/sensors/message-load.js';
import { sense, renderSense } from '../../src/sensors/sense.js';
import { sensorConfigSchema } from '../../src/config/sensor-config.js';
import { configuration } from '../fixtures/config-fixture.js';

const intents: MessageIntents = { act: 'act', ask: 'ask', fyi: 'fyi', ack: 'ack', declined: 'declined' };
const read = () => vi.mocked(childProcess.execFileSync);
const load = (messages: unknown[], time = '2026-11-16T12:00:00Z') => {
  vi.useFakeTimers().setSystemTime(new Date(time));
  return messageLoad({ thread: { threadId: 'coordinator' }, messages }, intents);
};

afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

it('counts inbound messages by configured intent and duplicate fyi in the last hour', () => {
  const report = load(transcript.messages);
  expect(report).toMatchObject({
    source: 'coordinator', window: 'last hour', since: '2026-11-16T11:00:00.000Z', until: '2026-11-16T12:00:00.000Z',
    sampledMessages: 15, inbound: 13, byIntent: { act: 1, ask: 1, fyi: 4, ack: 1, declined: 1 }, noIntent: 5,
    perHour: 13, duplicateFyi: 2,
  });
  expect(report.duplicateFyis).toEqual([
    { issue: 680, verb: 'deliver', text: 'super · fyi: #680 deliver merged' },
    { issue: 680, verb: 'task-impl', text: 'super · fyi: #680 task-impl published' },
  ]);
});

it('keeps perHour unknown without timestamps and uses transcript order for duplicate fyi', () => {
  const report = load([
    { role: 'user', text: 'implementer-683: task-impl published' },
    { role: 'user', text: 'imp-683 · fyi: task-impl published' },
    { role: 'user', text: 'super · fyi: task-impl published' },
  ]);
  expect(report).toMatchObject({ window: 'latest 100 messages', inbound: 3, noIntent: 1, perHour: null, duplicateFyi: 1,
    reason: expect.stringContaining('omits message timestamps') });
  expect(report).not.toHaveProperty('since');
  expect(report.duplicateFyis).toEqual([{ issue: 683, verb: 'task-impl', text: 'imp-683 · fyi: task-impl published' }]);
});

it('ignores earlier fyi without a publication, other verbs, missing issues and out-of-order timestamps', () => {
  const report = load([
    { role: 'user', at: '2026-11-16T11:00:00Z', text: 'super · fyi: #680 task-impl published' },
    { role: 'user', at: '2026-11-16T11:01:00Z', text: 'super: task-impl mentioned only' },
    { role: 'user', at: '2026-11-16T11:02:00Z', text: 'super: deliver merged' },
    { role: 'user', at: '2026-11-16T11:30:00Z', text: 'implementer-680-c2: task-impl published' },
    { role: 'user', at: '2026-11-16T11:20:00Z', text: 'imp-680 · fyi: task-impl published' },
    { role: 'user', at: '2026-11-16T11:31:00Z', text: 'super · fyi: task-impl published' },
  ]);
  expect(report).toMatchObject({ inbound: 6, noIntent: 3, duplicateFyi: 0 });
});

it('recognizes issue URLs and ignores publications without a sender or target', () => {
  const report = load([
    { role: 'user', at: '2026-11-16T11:00:00Z', text: 'super · fyi: https://github.com/maddevsio/i247/issues/681 task-impl published' },
    { role: 'user', at: '2026-11-16T11:01:00Z', text: 'task-impl published' },
  ]);
  expect(report).toMatchObject({ inbound: 2, noIntent: 1, byIntent: { fyi: 1 }, duplicateFyi: 0, perHour: 2 });
});

it('treats partially timestamped transcripts as untimestamped', () => {
  const report = load([
    { role: 'user', at: '2026-11-16T11:55:00Z', text: 'implementer-680-c2: task-impl published' },
    { role: 'user', text: 'super · fyi: #680 task-impl published' },
  ]);
  expect(report).toMatchObject({ window: 'latest 100 messages', perHour: null, duplicateFyi: 1 });
});

it('reports observed zero and rejects malformed activity', () => {
  expect(load([])).toMatchObject({
    inbound: 0, noIntent: 0, byIntent: { act: 0, ask: 0, fyi: 0, ack: 0, declined: 0 }, duplicateFyi: 0, perHour: null,
  });
  expect(() => messageLoad({ messages: [] }, intents)).toThrow();
});

it('reads the configured coordinator thread and keeps missing or failed sources unknown', () => {
  expect(messageLoadIncoming(undefined, 'coordinator', intents)).toMatchObject({ source: 'coordinator', inbound: null,
    reason: expect.stringContaining('scheduling.command') });
  expect(messageLoadIncoming('/path/t3', undefined, intents)).toMatchObject({ source: null, duplicateFyi: null });
  read().mockReturnValue(JSON.stringify({ thread: { threadId: 'coordinator' }, messages: [{ role: 'user', text: 'hello' }] }));
  expect(messageLoadIncoming('/path/t3', 'coordinator', intents)).toMatchObject({ source: 'coordinator', inbound: 1, noIntent: 1, perHour: null });
  expect(read()).toHaveBeenCalledWith('/path/t3', ['thread', 'show', 'coordinator', '--json', '--messages', '100'], expect.objectContaining({ timeout: 30000 }));
  read().mockReturnValue(JSON.stringify({ thread: { threadId: 'other' }, messages: [] }));
  expect(messageLoadIncoming('/path/t3', 'coordinator', intents)).toMatchObject({ inbound: null, reason: expect.stringContaining('different thread') });
  read().mockReturnValue('bad json');
  expect(messageLoadIncoming('/path/t3', 'coordinator', intents)).toMatchObject({ inbound: null, reason: expect.stringContaining('unavailable') });
  read().mockImplementation(() => { throw new Error('private diagnostic'); });
  expect(messageLoadIncoming('/path/t3', 'coordinator', intents).reason).not.toContain('private');
});

it('uses the scheduling thread and configured intents with threshold alerts', async () => {
  vi.useFakeTimers().setSystemTime(new Date('2026-11-16T12:00:00Z'));
  const config = configuration();
  config.projects.example.scheduling = { command: ['/path/t3'], threads: { coordinator: 'coordinator' }, schedules: {}, alias: '[test]' };
  config.projects.example.communication.intents = { act: 'act', ask: 'ask', fyi: 'fyi', ack: 'ack', declined: 'declined' };
  config.projects.example.sensors = { 'message-load': sensorConfigSchema.parse({ audience: ['supervisor'],
    thresholds: [{ path: 'noIntent', above: 4 }, { path: 'perHour', above: 12 }] }) };
  read().mockReturnValue(JSON.stringify(transcript));
  const report = await sense(config, 'example', 'message-load', 'supervisor');
  expect(report.sensors[0]).toMatchObject({ actNow: true, data: { inbound: 13, noIntent: 5, perHour: 13, duplicateFyi: 2 },
    thresholds: [{ path: 'noIntent', above: 4, value: 5 }, { path: 'perHour', above: 12, value: 13 }] });
  expect(renderSense(report)).toBe('message-load: inbound 13 (13/h); no-intent 5; act 1, ask 1, fyi 4, ack 1, declined 1; duplicate fyi 2 · act-now=yes\n');
  expect((await sense(config, 'example', 'message-load', 'reviewer')).sensors).toEqual([]);
  delete config.projects.example.scheduling;
  expect((await sense(config, 'example', 'message-load', 'supervisor')).sensors[0].data).toMatchObject({ inbound: null, reason: expect.stringContaining('scheduling.command') });
});

it('renders unknown rates and unavailable data without inventing counts', async () => {
  const config = configuration();
  config.projects.example.sensors = { 'message-load': sensorConfigSchema.parse({ command: [process.execPath, '-e', 'console.log(JSON.stringify({inbound:null,noIntent:null,perHour:null,duplicateFyi:null}))'] }) };
  expect(renderSense(await sense(config, 'example', 'message-load'))).toBe('message-load: inbound unknown (unknown/h); no-intent unknown; unknown; duplicate fyi unknown · act-now=no\n');
});
