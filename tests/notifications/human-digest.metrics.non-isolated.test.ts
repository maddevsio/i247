import { afterEach, expect, it, vi } from 'vitest';
import { telegramDriver } from '../../src/notifications/telegram-driver.js';
import { digestFixture } from '../fixtures/digest-fixture.js';
import { readTelegramBody } from '../fixtures/notifications/telegram-request.js';

type Sensor = NonNullable<ReturnType<typeof digestFixture>['digest']>['sensors'][number];

afterEach(() => vi.unstubAllEnvs());

async function telegramPayload(language: string, delivery: Sensor['data'], messages: Sensor['data']) {
  const message = digestFixture();
  const report = message.digest!;
  const { schema } = report.sensors[0];
  const sensor = (id: string, data: Sensor['data']): Sensor => {
    const descriptor = { id, schema, audience: [], thresholds: [] };
    return data === null
      ? { ...descriptor, status: 'unavailable', reason: 'Fixture source unavailable', data, actNow: null }
      : { ...descriptor, status: 'observed', data, actNow: false };
  };
  report.sensors = [sensor('delivery-waste', delivery), sensor('message-load', messages)];
  vi.stubEnv('I247_METRICS_TEST_TOKEN', 'fixture-bot');
  vi.stubEnv('I247_METRICS_TEST_CHAT', 'fixture-owner');
  const http = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response('{"ok":true}'));
  await telegramDriver({ tokenEnv: 'I247_METRICS_TEST_TOKEN', chatIdEnv: 'I247_METRICS_TEST_CHAT', timezone: 'UTC' }, http, language).send(message);
  expect(http).toHaveBeenCalledTimes(1);
  return readTelegramBody(http.mock.calls[0][1]);
}

it.each([
  ['ru-RU', '<b>Сводка · i247&lt;&amp;&gt; · UTC</b>',
    '<b>Поставки</b>\nПопытки CI на поставку: 3,56 · Повторы при смене базы: 7\nрешение→слияние неизвестно; решение→старт неизвестно; успешная CI→слияние неизвестно; пакет неизвестно',
    '<b>Сообщения CRD</b>\nВходящие: 23 · Без распознанного типа: 15 · Повторные fyi: 0'],
  ['en', '<b>Digest · i247&lt;&amp;&gt; · UTC</b>',
    '<b>Deliveries</b>\nCI attempts per delivery: 3.56 · Base-change reruns: 7\ndecided→merged unknown; decided→start unknown; green→merged unknown; batch unknown',
    '<b>CRD messages</b>\nInbound: 23 · Unrecognized intent: 15 · Duplicate fyi: 0'],
])('sends %s Telegram HTML with a rounded ratio and a sampled inbound total', async (language, title, deliveries, messages) => {
  const payload = await telegramPayload(language,
    { runsPerDelivery: 32 / 9, baseMoveReruns: 7, medianBatchSize: null, maxBatchSize: null },
    { inbound: 23, noIntent: 15, duplicateFyi: 0, perHour: null, window: 'latest 100 messages' });
  expect(payload).toEqual({ parse_mode: 'HTML', chat_id: 'fixture-owner', text: [title, deliveries, messages].join('\n\n') });
});

it('keeps zero metrics, including a measured zero for the last hour', async () => {
  const { text } = await telegramPayload('en', { runsPerDelivery: 0, baseMoveReruns: 0, medianDecidedToMergedMs: 0 },
    { inbound: 0, noIntent: 0, duplicateFyi: 0, perHour: 0, window: 'last hour' });
  expect(text).toContain('<b>Deliveries</b>\nCI attempts per delivery: 0 · Base-change reruns: 0');
  expect(text).toContain('decided→merged median 0m, max unknown');
  expect(text).toContain('<b>CRD messages</b>\nInbound: 0 · Unrecognized intent: 0 · Duplicate fyi: 0 · Inbound in the last hour: 0');
});

it('localizes unknown primary metrics when the sensor source is unavailable', async () => {
  const { text } = await telegramPayload('ru', null, null);
  expect(text).toBe([
    '<b>Сводка · i247&lt;&amp;&gt; · UTC</b>',
    '<b>Поставки</b>\nПопытки CI на поставку: неизвестно · Повторы при смене базы: неизвестно\nрешение→слияние неизвестно; решение→старт неизвестно; успешная CI→слияние неизвестно; пакет неизвестно',
    '<b>Сообщения CRD</b>\nВходящие: неизвестно · Без распознанного типа: неизвестно · Повторные fyi: неизвестно',
  ].join('\n\n'));
});
