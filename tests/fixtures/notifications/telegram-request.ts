import { z } from 'zod';

const telegramMessageSchema = z.looseObject({
  chat_id: z.string(),
  text: z.string(),
  parse_mode: z.literal('HTML').optional(),
});

export function readTelegramBody(init: RequestInit | undefined) {
  if (typeof init?.body !== 'string') throw new Error('Expected a JSON Telegram request body');
  return telegramMessageSchema.parse(JSON.parse(init.body));
}
