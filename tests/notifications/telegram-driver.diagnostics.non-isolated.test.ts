import { expect, it, vi } from 'vitest';
import { telegramDriver } from '../../src/notifications/telegram-driver.js';

const secret = 'private-token-chat-body-URL-response';
const message = { role: 'owner', threadId: 'owner', message: secret };
const channel = { tokenEnv: 'TOKEN_REF', chatIdEnv: 'CHAT_REF', format: 'compact' as const };

it.each([
  ['http', () => new Response(secret, { status: 429 }), 429],
  ['response', () => new Response(JSON.stringify({ ok: false, description: secret })), 200],
  ['response', () => new Response(secret), 200],
  ['response', () => new Response('null'), 200],
  ['network', () => { throw new Error(secret); }, 'unknown'],
] as const)('retains only safe %s metadata from the actual driver', async (stage, response, status) => {
  vi.stubEnv('TOKEN_REF', secret); vi.stubEnv('CHAT_REF', secret);
  const http = vi.fn<typeof fetch>().mockImplementation(async () => response());
  try {
    const error = await Promise.resolve(telegramDriver(channel, http).send(message)).catch((error: unknown) => error);
    if (!(error instanceof Error)) throw new Error('Expected Telegram delivery failure');
    expect(error.message).toContain(`stage=${stage}; status=${status}; payloadLength=${secret.length}`);
    expect(error.message).not.toContain(secret);
    expect(http).toHaveBeenCalledTimes(1);
  } finally { vi.unstubAllEnvs(); }
});

it('identifies rendering before transport without leaking the renderer error or private references', async () => {
  vi.stubEnv('TOKEN_REF', secret); vi.stubEnv('CHAT_REF', secret);
  const http = vi.fn<typeof fetch>();
  const malformed = { ...message, get message(): string { throw new Error(secret); } };
  try {
    const error = await Promise.resolve(telegramDriver(channel, http).send(malformed)).catch((error: unknown) => error);
    expect(error).toHaveProperty('message', 'Telegram delivery failed; outcome unknown (no automatic retry); stage=render; status=unknown; payloadLength=unknown');
    expect(http).not.toHaveBeenCalled();
  } finally { vi.unstubAllEnvs(); }
});

