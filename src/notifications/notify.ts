import type { FactoryConfig } from '../config/config.js';
import { resolveHumanContact } from '../config/human-contact.js';
import { sessionAlias } from '../bootstrap/session-alias.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { scheduleStore } from '../schedules/schedule-store.js';
import type { SendDriver } from '../schedules/schedule-driver.js';
import { notificationDriver } from './notification-driver.js';

/** Explicit sends persist their intent and leave uncertain delivery for operator reconciliation. */
export async function notify(config: FactoryConfig, project: string, role: string, session: string, text: string,
  driver?: SendDriver) {
  if (!(config.id === project)) throw new VerbRefusal('Unknown project');
  if (!Object.hasOwn(config.roles, role)) throw new VerbRefusal('Unknown role');
  if (resolveHumanContact(config, role) === 'none') throw new VerbRefusal(`Role ${role} cannot notify the owner (human: none)`);
  const channels = Object.values(config.notifications?.channels ?? {});
  if (!channels.some(channel => channel.events.includes('message'))) throw new VerbRefusal('No owner channel configured for message events');
  const message = `${sessionAlias(config, role, session)} ${text}`;
  const store = scheduleStore(config.root, 'notify');
  store.lock();
  try {
    const state = store.read();
    const key = JSON.stringify(['notify', role, session]);
    if (state[key]?.failed) throw new VerbRefusal('Previous notification outcome unknown; inspect notify.json before explicit reset');
    state[key] = { at: Date.now(), data: message, active: false, failed: true };
    store.save(state);
    await (driver ?? notificationDriver(config, ['message'])).send({ role: 'owner', threadId: 'owner', message });
    state[key].failed = false;
    store.save(state);
    return { version: 1, kind: 'notification', to: 'owner', status: 'sent' };
  } finally { store.release(); }
}
