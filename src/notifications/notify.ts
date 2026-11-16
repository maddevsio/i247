import type { FactoryConfig } from '../config/config.js';
import { resolveHumanContact } from '../config/human-contact.js';
import { sessionSenderTag } from '../bootstrap/session-sender-tag.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { scheduleStore } from '../schedules/schedule-store.js';
import type { SendDriver } from '../schedules/schedule-driver.js';
import { notificationDriver } from './notification-driver.js';

/** Explicit sends persist their intent and leave uncertain delivery for operator reconciliation. */
export async function notify(config: FactoryConfig, project: string, role: string, session: string, text: string,
  driver?: SendDriver) {
  if (!Object.hasOwn(config.projects, project)) throw new VerbRefusal('Unknown project');
  if (!Object.hasOwn(config.roles, role)) throw new VerbRefusal('Unknown role');
  if (resolveHumanContact(config, role) === 'none') throw new VerbRefusal(`Role ${role} cannot notify the owner (human: none)`);
  const channels = Object.values(config.projects[project].notifications?.channels ?? {});
  if (!channels.some(channel => channel.events.includes('message'))) throw new VerbRefusal('No owner channel configured for message events');
  const message = `${sessionSenderTag(config, project, role, session)} ${text}`;
  const store = scheduleStore(config.projects[project].root, 'notify');
  store.lock();
  try {
    const state = store.read();
    const key = JSON.stringify(['notify', role, session]);
    if (state[key]?.failed) throw new VerbRefusal('Previous notification outcome unknown; inspect notify.json before explicit reset');
    state[key] = { at: Date.now(), data: message, active: false, failed: true };
    store.save(state);
    await (driver ?? notificationDriver(config, project, ['message'])).send({ role: 'owner', threadId: 'owner', message });
    state[key].failed = false;
    store.save(state);
    return { version: 1, kind: 'notification', to: 'owner', status: 'sent' };
  } finally { store.release(); }
}
