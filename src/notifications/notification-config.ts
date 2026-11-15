import { z } from 'zod';

export const notificationEvent = z.enum(['schedule-digest', 'sensor-alert', 'message']);
const channel = z.strictObject({
  driver: z.literal('telegram').describe('Outbound delivery implementation.'),
  target: z.string().trim().min(1).describe('Telegram chat ID or channel username.'),
  events: z.array(notificationEvent).min(1).describe('Events delivered to the owner.'),
});
export const notificationsSchema = z.strictObject({
  channels: z.record(z.string().min(1), z.union([
    channel.extend({ tokenEnv: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/).describe('Environment variable NAME containing the bot credential; never its value.') }),
    channel.extend({ tokenFile: z.string().trim().min(1).describe('Credential file path; ~/ expands using the invoking user home directory. Never the credential value.') }),
  ])),
}).describe('Owner notification channels; select exactly one credential reference, resolved only at send time.');
