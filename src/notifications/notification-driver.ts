import { selectedConfigSource } from '../config/config-source.js';
import type { FactoryConfig } from '../config/config.js';
import type { SendDriver } from '../schedules/schedule-driver.js';
import type { z } from 'zod';
import type { notificationEvent } from '../config/notification-config.js';
import { telegramDriver } from './telegram-driver.js';

type Event = z.infer<typeof notificationEvent>;
type Channel = NonNullable<FactoryConfig['notifications']>['channels'][string];

export function notificationTargets(config: FactoryConfig, events: Event[]) {
  return Object.entries(config.notifications?.channels ?? {}).filter(([, channel]) =>
    events.some(event => channel.events.includes(event)));
}

export function notificationChannelDriver(config: FactoryConfig, channel: Channel) {
  return telegramDriver(channel, fetch, config.roles.supervisor?.language ?? config.language, config.githubReadiness?.repository, selectedConfigSource(config));
}

/** Channels reuse the digest send interface, so callers know no transport details. */
export function notificationDriver(config: FactoryConfig, events: Event[],
  driver: (channel: Channel) => SendDriver = channel => notificationChannelDriver(config, channel)): SendDriver {
  const channels = notificationTargets(config, events);
  return { async send(message) {
    for (const [, channel] of channels) await driver(channel).send(message);
  } };
}
