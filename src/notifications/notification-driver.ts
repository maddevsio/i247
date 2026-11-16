import type { FactoryConfig } from '../config/config.js';
import type { SendDriver } from '../schedules/schedule-driver.js';
import type { z } from 'zod';
import type { notificationEvent } from '../config/notification-config.js';
import { telegramDriver } from './telegram-driver.js';

type Event = z.infer<typeof notificationEvent>;
type Channel = NonNullable<FactoryConfig['projects'][string]['notifications']>['channels'][string];

/** Channels reuse the digest send interface, so callers know no transport details. */
export function notificationDriver(config: FactoryConfig, project: string, events: Event[],
  driver: (channel: Channel) => SendDriver = channel => telegramDriver(channel, fetch,
    config.roles.supervisor?.language ?? config.projects[project].language)): SendDriver {
  const channels = Object.values(config.projects[project].notifications?.channels ?? {});
  return { async send(message) {
    for (const channel of channels.filter(channel => events.some(event => channel.events.includes(event)))) {
      await driver(channel).send(message);
    }
  } };
}
