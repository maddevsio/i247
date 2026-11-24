import { afterEach, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { readThreadMetadata } from '../../../src/sensors/thread-observation/thread-reader.js';
import { threadObservationBrief } from '../../../src/sensors/thread-observation/observation.js';
import { snapshot } from './fixtures.js';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
const execute = vi.mocked(execFileSync);
afterEach(() => vi.resetAllMocks());

function rawMetadata() {
  return { thread: { ...snapshot().runtime!.thread, latestRunId: 'last-run', providerInstanceId: 'synthetic-provider', model: 'synthetic-model',
    createdAt: '2020-01-01T00:00:00Z', updatedAt: '2020-01-01T00:00:00Z' },
    messages: [{ text: 'discard history even if unexpectedly returned' }] };
}

describe('verified executable thread metadata boundary', () => {
  it.each([{ command: '/portable/bin/t3' }, { command: ['node', '/portable/t3.mjs'] }])('reads configured $command without collecting messages', async ({ command }) => {
    execute.mockReturnValue(JSON.stringify(rawMetadata()));
    const input = snapshot();
    const result = await readThreadMetadata(command, input.subject, () => input.now, input.freshMs);
    const [executable, args, options] = execute.mock.calls[0];
    expect(executable).toBe(typeof command === 'string' ? command : process.execPath);
    expect(args).toEqual([...(typeof command === 'string' ? [] : command.slice(1)),
      'thread', 'show', input.subject.threadId, '--messages', '0', '--json']);
    expect(options).toMatchObject({ timeout: 30000, maxBuffer: 1048576, encoding: 'utf8' });
    expect(result).toMatchObject({ acquisition: 'thread-metadata-only',
      capabilities: { threadMetadata: 'observed', context: 'unknown', queue: 'unknown', approvals: 'unsupported' } });
    expect(result.queue.runtime).toMatchObject({ observedAt: input.now, providerInstanceId: 'synthetic-provider',
      model: 'synthetic-model', latestRunId: 'last-run', pendingRuntimeRequests: 0, inputWait: null, approvalState: 'unknown' });
    expect(result.queue.visibleQueuedCount).toBeNull();
    expect(result.context.fillRatio).toBeNull();
    expect(threadObservationBrief(result)).toContain('Runtime source=T3 CLI thread show');
    expect(JSON.stringify(result)).not.toContain('discard history');
  });
  it.each([
    { payload: '{}', reason: 'schema-incompatible' },
    { payload: 'null', reason: 'schema-incompatible' },
    { payload: '5', reason: 'schema-incompatible' },
    { payload: '{', reason: 'unavailable or invalid JSON' },
    { payload: JSON.stringify({ thread: { ...rawMetadata().thread, threadId: 'other' } }), reason: 'binding mismatch' },
    { payload: 'process-error', reason: 'unavailable or invalid JSON' },
  ])('preserves unknown for $reason', async ({ payload, reason }) => {
    execute.mockImplementation(() => { if (payload === 'process-error') throw new Error('private stderr'); return payload; });
    const input = snapshot(); const facts = await readThreadMetadata('/portable/t3', input.subject, () => input.now, 60000);
    expect(facts.acquisition).toBe('thread-metadata-unavailable');
    expect(facts.acquisitionReason).toContain(reason);
    expect(facts.queue.runtime).toBeNull();
    expect(JSON.stringify(facts)).not.toContain('private stderr');
  });
});
