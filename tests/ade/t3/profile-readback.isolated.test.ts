import { expect, it, vi } from 'vitest';
import { native, root, threadId } from '../../fixtures/runtime/t3-transport.js';
import { readEffectiveT3Profile } from '../../../src/ade/t3/profile-readback.js';

it('reads the requested thread with no mutation flags', async () => {
  const selection = { instanceId: 'team-a', model: 'claude-opus-5-6', options: [{ id: 'effort', value: 'medium' }] };
  native.mockImplementationOnce((_file, _args, _options, done) => done(null, JSON.stringify(selection)));
  await expect(readEffectiveT3Profile(root, threadId)).resolves.toEqual(selection);
  expect(native.mock.calls[0]?.[1]).toEqual(['thread', 'configure', '--base-dir', root, '--json', threadId]);
});

it.each(['{"options":[]}', 'malformed'])('keeps an unsuccessful readback unknown (%s)', async output => {
  native.mockImplementationOnce((_file, _args, _options, done) => done(null, output));
  await expect(readEffectiveT3Profile(root, threadId)).resolves.toBeUndefined();
});

it('leaves readback unknown when the default T3 CLI is unavailable', async () => {
  vi.stubEnv('T3CODE_CLI_PATH', '');
  native.mockImplementationOnce((_file, _args, _options, done) => done(new Error('command unavailable')));
  await expect(readEffectiveT3Profile(root, threadId)).resolves.toBeUndefined();
});
