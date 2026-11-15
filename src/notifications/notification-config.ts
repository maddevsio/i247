import { z } from 'zod';

export const notificationEvent = z.enum(['schedule-digest', 'sensor-alert', 'message']);
const environment = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/).describe('Environment variable NAME; never the private value.');
const file = z.string().trim().min(1).describe('Private value file path; ~/ expands using the invoking user home directory.');
const channel = z.strictObject({
  driver: z.literal('telegram').describe('Outbound delivery implementation.'),
  events: z.array(notificationEvent).min(1).describe('Events delivered to the owner.'),
});
export const notificationsSchema = z.strictObject({
  channels: z.record(z.string().min(1), z.union([
    channel.extend({ tokenEnv: environment, chatIdEnv: environment }),
    channel.extend({ tokenEnv: environment, chatIdFile: file }),
    channel.extend({ tokenFile: file, chatIdEnv: environment }),
    channel.extend({ tokenFile: file, chatIdFile: file }),
  ])),
}).describe('Owner channels; select exactly one reference each for bot credential and chat ID. Values resolve only at send time.');
