import type { FactoryConfig } from '../config/config.js';
import type { DigestMessage, SendDriver } from '../schedules/schedule-driver.js';
import type { z } from 'zod';
import type { notificationEvent } from '../config/notification-config.js';
import { telegramDriver } from './telegram-driver.js';

type Event = z.infer<typeof notificationEvent>;
type Channel = NonNullable<FactoryConfig['notifications']>['channels'][string];

function configuredChannels(config: FactoryConfig, events: Event[]) {
  return Object.entries(config.notifications?.channels ?? {}).filter(([, channel]) => events.some(event => channel.events.includes(event)));
}

export function previewNotifications(config: FactoryConfig, events: Event[], message: DigestMessage) {
  const language = config.roles.supervisor?.language ?? config.language;
  return configuredChannels(config, events).map(([channel, settings]) => ({
    channel, message: telegramDriver(settings, fetch, language).format!(message),
  }));
}

/** Channels reuse the digest send interface, so callers know no transport details. */
export function notificationDriver(config: FactoryConfig, events: Event[],
  driver: (channel: Channel) => SendDriver = channel => telegramDriver(channel, fetch,
    config.roles.supervisor?.language ?? config.language)): SendDriver {

  const channels = configuredChannels(config, events);
  return { async send(message) {
    for (const [, channel] of channels) {
      await driver(channel).send(message);
    }
  } };
}
