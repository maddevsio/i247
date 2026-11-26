import { createHash } from 'node:crypto';
import type { FactoryConfig } from '../config/config.js';
import { managementKey, updateManagement } from '../runtime/management-state.js';
import { requireReleasedWriter } from '../task/writer-release.js';
import { notificationDriver } from './notification-driver.js';
import { workflowNotification, type WorkflowEvent } from './workflow-event.js';

export async function notifyWorkflowEvent(config: FactoryConfig, configPath: string, event: WorkflowEvent,
  identity: readonly string[], sourceRun: string, occurredAt = new Date().toISOString()) {
  const notifications = config.notifications;
  const environment = config.t3?.environmentId;
  if (!notifications?.workflowOrigin || !environment ||
    !Object.values(notifications.channels).some(channel => channel.events.includes(event.type))) {
    return { id: null, status: 'disabled' as const };
  }
  requireReleasedWriter(config.githubReadiness?.testFixture === true, configPath);
  const source = new URL('/workflows', notifications.workflowOrigin);
  source.search = new URLSearchParams({ env: environment, run: sourceRun }).toString();
  const id = createHash('sha256').update(JSON.stringify([environment, event.type, ...identity])).digest('hex');
  const principal = managementKey(configPath);
  const envelope = workflowNotification.parse({ ...event, id, version: 1, occurredAt, source: source.href });
  const receipt = await updateManagement(config, principal, database => {
    const saved = database.prepare('SELECT sent FROM workflow_notification WHERE id = ?').get(id);
    if (saved) return saved.sent === 1 ? 'sent' as const : 'unknown' as const;
    database.prepare('INSERT INTO workflow_notification (id, event) VALUES (?, ?)').run(id, JSON.stringify(envelope));
    return null;
  });
  if (receipt) return { id, status: receipt };
  try {
    await notificationDriver(config, [event.type]).send({ role: 'owner', threadId: 'owner', message: '', event: envelope });
  } catch {
    // The driver may have written before failure. Retain the envelope without transport details.
    return { id, status: 'unknown' as const };
  }
  await updateManagement(config, principal, database => {
    database.prepare('UPDATE workflow_notification SET sent = 1 WHERE id = ?').run(id);
  });
  return { id, status: 'sent' as const };
}
