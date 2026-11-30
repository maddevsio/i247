import { environmentReference } from './environment-reference.js';
import { z } from 'zod';

const workflowEventTypes = ['observer-fact', 'supervisor-result', 'management-escalation', 'task-started'] as const;
export const notificationEvent = z.enum(['schedule-digest', 'sensor-alert', 'message', ...workflowEventTypes]);
const environment = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/).describe('Environment variable NAME; never the private value.');
const file = z.string().trim().min(1).describe('Private value file path; ~/ expands using the invoking user home directory.');
const channel = z.strictObject({
  driver: z.literal('telegram').describe('Outbound delivery implementation.'),
  events: z.array(notificationEvent).min(1).describe('Events delivered to the owner.'),
  format: z.enum(['compact', 'human']).optional().describe('Override the driver layout; Telegram defaults to human.'),
  timezone: z.string().refine(value => {
    try { new Intl.DateTimeFormat('en', { timeZone: value }); return true; }
    catch { return false; }
  }, 'Expected a valid timezone').optional().describe('Local reset timezone; defaults to the host timezone.'),
});
export const notificationsSchema = z.strictObject({
  workflowOrigin: z.url({ protocol: /^https?$/ }).refine(value => URL.parse(value)?.origin === value,
    'Expected the T3 web origin with no path, query, or credentials').optional().describe('T3 web origin for links to the source of workflow notifications.'),
  channels: z.record(z.string().min(1), z.union([
    channel.extend({ token: environmentReference, chatId: environmentReference }),
    channel.extend({ tokenEnv: environment, chatIdEnv: environment }),
    channel.extend({ tokenEnv: environment, chatIdFile: file }),
    channel.extend({ tokenFile: file, chatIdEnv: environment }),
    channel.extend({ tokenFile: file, chatIdFile: file }),
  ])),
}).refine(value => !Object.values(value.channels).some(channel => channel.events.some(event => event === 'observer-fact' || event === 'supervisor-result' || event === 'management-escalation')) || Boolean(value.workflowOrigin),
  { path: ['workflowOrigin'], message: 'Configure the T3 web origin for workflow events' }).describe('Owner channels; select exactly one reference each for bot credential and chat ID. Values resolve only at send time.');

export function taskNotificationOrigin(origin: string) {
  const host = new URL(origin).hostname.replace(/\.$/, '');
  return !/^(\*$|localhost$|127\.|0\.0\.0\.0$|\[::1\]$|\[::\]$|\[::ffff:7f)/.test(host);
}
