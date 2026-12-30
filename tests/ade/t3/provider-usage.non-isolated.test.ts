import { afterEach, expect, it, vi } from 'vitest';
import * as transport from '../../../src/ade/t3/read-transport.js';
import * as session from '../../../src/ade/t3/read-session.js';
import * as projection from '../../../src/ade/t3/thread-projection.js';
import * as rpc from '../../../src/ade/t3/orchestration-rpc.js';
import { readT3ProviderUsage } from '../../../src/ade/t3/provider-usage.js';

afterEach(() => vi.restoreAllMocks());

function boundary(thread: { id: string; archivedAt?: string; deletedAt?: string }) {
  vi.spyOn(transport, 'discoverT3Reader').mockResolvedValue({
    home: '/fixture', origin: new URL('http://127.0.0.1:12345'),
    descriptor: { environmentId: 'expected', serverVersion: '0.1.17', orchestrationProtocolVersion: 2 },
  });
  vi.spyOn(session, 'withT3Session').mockImplementation((_home, run) => run('controlled'));
  vi.spyOn(projection, 'boundedThread').mockResolvedValue({ projection: { thread } });
  return vi.spyOn(rpc, 't3OrchestrationRequest');
}

const observedAt = '2026-11-10T12:00:00.000Z';

it('refuses to read quota from another environment even when the caller ID matches', async () => {
  const request = boundary({ id: 'caller' });
  await expect(readT3ProviderUsage('caller', 'different')).rejects.toThrow('does not match');
  expect(request).not.toHaveBeenCalled();
});

it.each([{ id: 'different' }, { id: 'caller', archivedAt: observedAt }, { id: 'caller', deletedAt: observedAt }])(
  'refuses to refresh an unverified T3 caller %j', async thread => {
    const request = boundary(thread);
    await expect(readT3ProviderUsage('caller', 'expected', { instanceId: 'work' })).rejects.toThrow('caller is unavailable');
    expect(request).not.toHaveBeenCalled();
  },
);

it('preserves valid windows when a provider snapshot also carries unsupported rows', async () => {
  const request = boundary({ id: 'caller' }).mockResolvedValue({ providers: [
    { driver: 'cursor' },
    { driver: 'codex', instanceId: 'work', enabled: true, installed: true, models: [{ slug: 'astra', capabilities: {
      optionDescriptors: [{ id: 'reasoningEffort', type: 'select', options: [{ id: 'medium' }] }],
    } }], usageLimits: {
      checkedAt: observedAt, windows: [{ kind: 'unsupported' },
        { kind: 'weekly', label: 'Weekly', id: 'weekly', usedPercent: 100 }],
    } },
  ] });
  const snapshot = await readT3ProviderUsage('caller', 'expected');
  expect(snapshot).toMatchObject({ complete: false, providers: [{ instanceId: 'work',
    models: [{ slug: 'astra', capabilities: { optionDescriptors: [{ id: 'reasoningEffort', options: [{ id: 'medium' }] }] } }],
    usageLimits: { windows: [{ id: 'weekly' }] },
  }] });
  expect(request).toHaveBeenCalledExactlyOnceWith(expect.any(URL), 'controlled', { tag: 'server.getConfig', payload: {} });
});
