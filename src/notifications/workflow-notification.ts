import { t3Environment } from '../config/t3-selectors.js';
import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { taskNotificationOrigin } from '../config/notification-config.js';
import type { FactoryConfig } from '../config/config.js';
import { managementKey, updateManagement } from '../runtime/management-state.js';
import { requireReleasedWriter } from '../task/writer-release.js';
import { notificationChannelDriver, notificationTargets } from './notification-driver.js';
import { workflowNotification, type WorkflowEvent, type WorkflowNotification } from './workflow-event.js';

export async function notifyWorkflowEvent(config: FactoryConfig, configPath: string, event: WorkflowEvent,
  identity: readonly string[], sourceRun: string, occurredAt = new Date().toISOString()) {
  const origin = config.notifications?.workflowOrigin;
  const environment = t3Environment(config);
  const targets = notificationTargets(config, [event.type]);
  if (!origin || !environment || !targets.length) return { id: null, status: 'disabled' as const };
  if (event.type === 'task-started' && !taskNotificationOrigin(origin)) return { id: null, status: 'disabled' as const };
  const source = new URL('/workflows', origin);
  source.search = new URLSearchParams({ env: environment, run: sourceRun }).toString();
  const id = createHash('sha256').update(JSON.stringify([environment, event.type, ...identity])).digest('hex');
  const envelope = workflowNotification.parse({ ...event, id, version: 1, occurredAt, source: source.href });
  const statuses = await Promise.all(targets.map(target => sendRoute(config, configPath, envelope, target)));
  return { id, status: statuses.every(status => status === 'sent') ? 'sent' as const : 'unknown' as const };
}

async function sendRoute(config: FactoryConfig, path: string, envelope: WorkflowNotification,
  [key, channel]: ReturnType<typeof notificationTargets>[number]) {
  try {
    requireReleasedWriter(config.githubReadiness?.testFixture === true, path);
    const principal = managementKey(path);
    const reservation = await updateManagement(config, principal, database => reserve(database, envelope, key));
    if (reservation.status !== 'reserved') return reservation.status;
    await notificationChannelDriver(config, channel).send({ role: 'owner', threadId: 'owner', message: '', event: reservation.event });
    await updateManagement(config, principal, database => {
      database.prepare('UPDATE workflow_notification_route SET sent = 1 WHERE id = ? AND channel = ?').run(envelope.id, key);
    });
    return 'sent';
  } catch {
    // A reservation must precede any send. An unconfirmed send is never repeated and never blocks work.
    return 'unknown';
  }
}

function reserve(database: DatabaseSync, envelope: WorkflowNotification, channel: string) {
  const id = envelope.id;
  database.prepare('INSERT INTO workflow_notification (id, event) VALUES (?, ?) ON CONFLICT(id) DO NOTHING').run(id, JSON.stringify(envelope));
  const claim = database.prepare('INSERT INTO workflow_notification_route (id, channel) VALUES (?, ?) ON CONFLICT(id, channel) DO NOTHING').run(id, channel);
  if (claim.changes === 0) {
    const saved = database.prepare('SELECT sent FROM workflow_notification_route WHERE id = ? AND channel = ?').get(id, channel)!;
    return { status: saved.sent === 1 ? 'sent' as const : 'unknown' as const };
  }
  const saved = database.prepare('SELECT event FROM workflow_notification WHERE id = ?').get(id)!;
  const event = workflowNotification.parse(JSON.parse(String(saved.event)));
  if (event.type === 'task-started' && !taskNotificationOrigin(event.source)) {
    throw new Error('Stored task notification has an unusable T3 origin');
  }
  return { status: 'reserved' as const, event };
}
