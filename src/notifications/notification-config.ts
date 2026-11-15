import { z } from 'zod';

export const notificationEvent = z.enum(['schedule-digest', 'sensor-alert', 'message']);
export const notificationsSchema = z.strictObject({
  channels: z.record(z.string().min(1), z.strictObject({
    driver: z.literal('telegram').describe('Outbound delivery implementation.'),
    target: z.string().trim().min(1).describe('Telegram chat ID or channel username.'),
    tokenEnv: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/).describe('Environment variable NAME containing the bot credential; never its value.'),
    events: z.array(notificationEvent).min(1).describe('Events delivered to the owner.'),
  })),
}).describe('Owner notification channels; credentials are resolved only at send time.');
