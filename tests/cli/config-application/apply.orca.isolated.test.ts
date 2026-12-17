import { afterEach, expect, it, vi } from 'vitest';
import * as child from 'node:child_process';
import { orcaExecutable } from '../../../src/ade/orca/executable.js';
import { applicationStore } from '../../../src/config/application-store.js';
import { coreStore } from '../../../src/config/state/core-store.js';
import { registerBinding } from '../../../src/config/state/bindings.js';
import { applicationScenario } from '../../fixtures/configuration/config-application.js';

vi.mock('../../../src/ade/orca/executable.js', async importOriginal => ({
  ...await importOriginal<typeof import('../../../src/ade/orca/executable.js')>(),
  orcaExecutable: vi.fn(),
}));
vi.mock('node:child_process', { spy: true });
const spawnSync = child.spawnSync;
const receipt = (requestId: string, orcaSessionId = 'chat') =>
  ({ ok: true, result: { status: 'accepted', receipt: { requestId, orcaSessionId } } });
const wait = (status: string, extra = {}) => ({ ok: true, result: { status, requestId: 'request', ...extra } });

type Response = Record<string, unknown> | undefined | (() => unknown);

function scenario(...replies: Response[]) {
  const s = applicationScenario();
  delete s.config.scheduling!.threads.coordinator;
  s.persist();
  const bind = (sessionId: string) => registerBinding(s.config, 'coordinator', sessionId, 'fixture',
    { kind: 'standalone', role: 'coordinator' }, { backend: 'orca', surface: 'chat', sessionId });
  bind('chat');
  const calls: string[][] = [];
  vi.mocked(orcaExecutable).mockReturnValue('/fixture/orca-ide');
  vi.spyOn(child, 'spawnSync').mockImplementation((...args: Parameters<typeof child.spawnSync>) => {
    if (args[0] !== '/fixture/orca-ide') return spawnSync(...args);
    calls.push(args[1] as unknown as string[]);
    const response = replies.shift();
    const reply: unknown = typeof response === 'function' ? response() : response;
    return { pid: 1, output: [], status: 1, signal: null, stdout: reply ? JSON.stringify(reply) : '', stderr: '' };
  });
  return { ...s, calls, bind, read: () => applicationStore(s.config).read()! };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.mocked(orcaExecutable).mockReset();
});

it('retains the request over repeated apply and deduplicates an own successful turn', () => {
  const s = scenario(receipt('request'), wait('timed_out'), wait('done', { turn: 'own', outcome: 'success' }));
  expect(s.apply().announcement.status).toBe('pending');
  expect(s.read().orcaNotice).toMatchObject({ requestId: 'request', admission: 'accepted', turn: 'pending' });
  expect(s.apply().announcement.status).toBe('succeeded');
  expect(s.apply().announcement.status).toBe('succeeded');
  expect(s.calls.map(args => args.slice(0, 3))).toEqual([
    ['agent', 'send', 'chat'], ['agent', 'wait', 'request'], ['agent', 'wait', 'request'],
  ]);
});

it('supersedes an unresolved send, retaining evidence through A to B to A and a recipient change', () => {
  const s = scenario(undefined, undefined, undefined, undefined);
  const a = s.apply();
  const first = s.read().orcaNotice;
  s.config.delivery.strategy = 'batch'; s.persist(); s.apply();
  s.config.delivery.strategy = 'serial'; s.persist();
  expect(s.apply().revision).toBe(a.revision);
  expect(s.read().orcaNotice?.id).not.toBe(first?.id);
  s.bind('other'); s.apply();
  expect(s.read().supersededNotices).toHaveLength(3);
  expect(s.read().supersededNotices?.[0]).toEqual(first);
  expect(s.calls.map(args => args[2])).toEqual(['chat', 'chat', 'chat', 'other']);
});

it.each([
  [undefined, undefined, 'unknown', 'unknown'],
  [{ ok: false, error: { code: 'send_refused' } }, undefined, 'refused', 'unknown'],
  [{ ok: false, error: { code: 'runtime_timeout', data: { orchestrationRequestId: 'request' } } },
    wait('done', { turn: 'own', outcome: 'failure' }), 'accepted', 'failed'],
  [receipt('request'), wait('done', { turn: 'shared', outcome: 'success' }), 'accepted', 'unknown'],
  [receipt('request'), wait('fenced'), 'accepted', 'unknown'],
  [receipt('request'), wait('refused', { reason: 'rejected_before_turn' }), 'accepted', 'failed'],
  [receipt('request'), wait('refused', { reason: 'send_refused' }), 'refused', 'unknown'],
])('preserves admission and turn evidence from %j and %j', (send, observation, admission, turn) => {
  const s = scenario(send, observation);
  s.apply();
  expect(s.read().orcaNotice).toMatchObject({ admission, turn });
  s.apply();
  expect(s.calls.filter(args => args[1] === 'send')).toHaveLength(1);
});

it('leaves an unsent intent available while the CLI is unavailable', () => {
  const s = scenario(receipt('request'), undefined, wait('done', { turn: 'own', outcome: 'success', orcaSessionId: 'chat' }));
  vi.mocked(orcaExecutable).mockReturnValue(undefined);
  expect(s.apply().announcement.status).toBe('pending');
  expect(s.calls).toHaveLength(0);
  vi.mocked(orcaExecutable).mockReturnValue('/fixture/orca-ide');
  expect(s.apply().announcement.status).toBe('pending');
  vi.mocked(orcaExecutable).mockReturnValue(undefined);
  expect(s.apply().announcement.status).toBe('pending');
  vi.mocked(orcaExecutable).mockReturnValue('/fixture/orca-ide');
  expect(s.apply().announcement.status).toBe('succeeded');
  s.bind('other'); s.apply();
  expect(s.read().supersededNotices).toBeUndefined();
});

it.each([
  [{ ok: true, result: { status: 'refused' } }, undefined, 'refused'],
  [{ ok: false, error: { code: 'agent_not_found', message: 'Unknown chat. Nothing was sent.' } }, undefined, 'refused'],
  [receipt('request', 'different'), wait('done', { orcaSessionId: 'different' }), 'unknown'],
  [{ ok: false, error: { code: 'runtime_timeout', data: { requestId: 'request' } } }, { ok: false }, 'unknown'],
])('records refusal or uncertainty from %j', (send, observation, admission) => {
  const s = scenario(send, observation);
  s.apply();
  expect(s.read().orcaNotice).toMatchObject({ admission, turn: 'unknown' });
});


it('merges a late wait into the superseded intent while a new activation sends separately', () => {
  const s = scenario(receipt('request'), () => {
    expect(s.read().orcaNotice?.requestId).toBe('request');
    s.bind('other');
    s.apply();
    return wait('done', { turn: 'own', outcome: 'success' });
  }, receipt('second', 'other'), { ok: true, result: { status: 'timed_out', requestId: 'second' } });
  s.apply();
  expect(s.read()).toMatchObject({
    orcaNotice: { requestId: 'second', turn: 'pending' },
    supersededNotices: [{ requestId: 'request', turn: 'succeeded' }],
  });
});

it('does not resurrect the old application record after state reconciliation during a wait', () => {
  const s = scenario(receipt('request'), () => {
    coreStore(s.config).update((core, save) => {
      delete core!.application;
      save(core!);
    });
    return wait('done', { turn: 'own', outcome: 'success' });
  });
  expect(s.apply().announcement.status).toBe('pending');
  expect(applicationStore(s.config).read()).toBeUndefined();
});

it.each(['timed_out', 'unproven'])('keeps concurrent success when the earlier wait returns %s', status => {
  const s = scenario(receipt('request'), () => {
    expect(s.apply().announcement.status).toBe('succeeded');
    return wait(status);
  }, wait('done', { turn: 'own', outcome: 'success' }));
  expect(s.apply().announcement.status).toBe('succeeded');
  expect(s.calls.filter(args => args[1] === 'send')).toHaveLength(1);
});

it('retains an ID in a structured pre-admission refusal without starting a wait', () => {
  const s = scenario({ ok: false, error: { code: 'send_refused', data: { requestId: 'request' } } });
  s.apply();
  expect(s.read().orcaNotice).toMatchObject({ requestId: 'request', admission: 'refused', turn: 'unknown' });
  expect(s.calls).toHaveLength(1);
});

it.each([
  { ok: true, result: { receipt: { requestId: 'request', orcaSessionId: 12 } } },
  { ok: false, error: { data: { orchestrationRequestId: 'request', requestId: 12 } } },
])('recovers a valid request ID from a malformed response %j', send => {
  const s = scenario(send, wait('unproven'), wait('done', { turn: 'own', outcome: 'success' }));
  expect(s.apply().announcement.status).toBe('unknown');
  expect(s.read().orcaNotice).toMatchObject({ requestId: 'request', admission: 'unknown' });
  expect(s.apply().announcement.status).toBe('succeeded');
  expect(s.apply().announcement.status).toBe('succeeded');
  expect(s.calls.map(args => args.slice(1, 3))).toEqual([
    ['send', 'chat'], ['wait', 'request'], ['wait', 'request'],
  ]);
});

it('lets verified success settle after a concurrent inconclusive observation', () => {
  const s = scenario(receipt('request'), () => {
    expect(s.apply().announcement.status).toBe('unknown');
    return wait('done', { turn: 'own', outcome: 'success' });
  }, wait('unproven'));
  expect(s.apply().announcement.status).toBe('succeeded');
  expect(s.apply().announcement.status).toBe('succeeded');
  expect(s.calls).toHaveLength(3);
});
