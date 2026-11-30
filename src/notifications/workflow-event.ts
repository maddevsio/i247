import { z } from 'zod';
import { escapeHtml } from './human-digest.js';

export const supervisorOutcome = z.enum(['observed', 'blocked', 'unknown']);
const issueNumber = z.int().positive();
const payloads = z.discriminatedUnion('type', [
  z.object({ type: z.literal('observer-fact'), payload: z.object({
    factId: z.string().min(1), audience: z.string().min(1), load5: z.number().nullable(),
  }) }),
  z.object({ type: z.literal('supervisor-result'), payload: z.object({ issue: issueNumber, outcome: supervisorOutcome }) }),
  z.object({ type: z.literal('management-escalation'), payload: z.object({
    issue: issueNumber, report: z.string().trim().min(1),
  }) }),
  z.object({ type: z.literal('task-started'), payload: z.object({ issue: issueNumber, threadId: z.string().min(1), environmentId: z.string().regex(/^[A-Za-z0-9-]+$/).optional() }) }),
]);

export type WorkflowEvent = z.input<typeof payloads>;
export const workflowNotification = payloads.and(z.object({
  id: z.string().regex(/^[a-f0-9]{64}$/),
  version: z.literal(1),
  occurredAt: z.iso.datetime(),
  source: z.url({ protocol: /^https?$/ }),
}));
export type WorkflowNotification = z.infer<typeof workflowNotification>;

export function implementerThreadUrl(payload: { environmentId?: string; threadId: string }) {
  if (!payload.environmentId || payload.threadId === '.' || payload.threadId === '..') return undefined;
  return `https://app.t3.codes/threads/${encodeURIComponent(payload.environmentId)}/${encodeURIComponent(payload.threadId)}`;
}

type TaskStart = Extract<WorkflowNotification, { type: 'task-started' }>;

export function workflowNotificationText(event: Exclude<WorkflowNotification, TaskStart>) {
  switch (event.type) {
    case 'observer-fact':
      return `Host load observed for ${event.payload.audience}: load5 ${event.payload.load5 ?? 'unavailable'}.\n${event.source}`;
    case 'management-escalation':
      return `${event.payload.report}\n${event.source}`;
    case 'supervisor-result':
      return `Supervisor result for issue #${event.payload.issue}: ${event.payload.outcome}.\n${event.source}`;
  }
}

export function taskStartedTelegram(event: TaskStart, repository: string | undefined) {
  if (!repository) throw new Error('Task notification requires its configured GitHub repository');
  const { issue } = event.payload;
  const issueUrl = new URL(`/${repository}/issues/${issue}`, 'https://github.com');
  const link = (url: string, label: string) => `<a href="${escapeHtml(url).replaceAll('"', '&quot;')}">${label}</a>`;
  const thread = implementerThreadUrl(event.payload);
  const links = [link(issueUrl.href, `Task #${issue}`)];
  if (thread) links.push(link(thread, 'Открыть тред исполнителя в T3'));
  if (event.source !== thread) links.push(link(event.source, 'T3 workflow run'));
  return `<b>Task started</b>\n${links.join(' · ')}`;
}
