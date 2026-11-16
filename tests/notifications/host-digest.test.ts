import { expect, it } from 'vitest';
import { hostDigest } from '../../src/notifications/host-digest.js';
import { humanDigest } from '../../src/notifications/human-digest.js';
import { compactDigest } from '../../src/notifications/compact-digest.js';
import { telegramScreenshot } from '../fixtures/notifications/telegram-screenshot.js';

it('renders received disk/CPU facts in separate localized host lines without changing machine output', () => {
  const message = telegramScreenshot();
  const original = JSON.stringify(message);
  const text = humanDigest(message, 'ru', 'Europe/Moscow');
  for (const fact of ['<b>Хост</b>\nНагрузка (5 мин): 4,4 / 8 CPU', 'CPU: 61% за 8,8 с (среднее)',
    'Диск · project-24-7', 'Доступно: 811,4 ГБ / 983,3 ГБ', '82,5% доступно · 17.11, 01:26 GMT+3',
    '<b>Квоты · GMT+3</b>\n\n<b>🟡 codex</b>', '\n\n<b>⚪ claude</b>\nбанк RESET: неизвестно',
    '<b>⚪ kimi: неизвестно</b>', '<b>Задачи · открыто 25</b>', 'могут пересекаться']) expect(text).toContain(fact);
  const machine = compactDigest(message.digest!);
  for (const raw of ['/media/blitz/hdd/development/project-24-7', '811448418304 B', '983349346304 B', '8830 ms',
    '2026-11-16T22:26:13.514Z']) expect(machine).toContain(raw);
  expect(JSON.stringify(message)).toBe(original);
});

it.each([
  [0, '0 Б', '0 B'], [999, '999 Б', '999 B'], [1000, '1 КБ', '1 KB'],
  [1500000, '1,5 МБ', '1.5 MB'], [999950, '1 МБ', '1 MB'],
  [1000000000000, '1 ТБ', '1 TB'], [1234567890000000, '1 234,6 ТБ', '1,234.6 TB'],
])('uses decimal SI units and promotes rounding for %s bytes', (value, ru, en) => {
  const host = { load5: 0, cpus: 8, cpuPercent: 0, cpuIntervalMs: 1000,
    disk: { path: '/', availableBytes: value, totalBytes: value, availablePercent: 100, observedAt: '2026-11-16T22:26:13.514Z' } };
  expect(hostDigest(host, 'ru', 'UTC')).toContain(`Доступно: ${ru} / ${ru}`);
  expect(hostDigest(host, 'en', 'UTC')).toContain(`Available: ${en} / ${en}`);
});

it('keeps missing facts unknown and escapes dynamic filesystem and stage labels', () => {
  expect(hostDigest({ load5: null, cpus: 8 }, 'ru')).toContain('CPU: неизвестно');
  expect(hostDigest({ load5: null, cpus: 8 }, 'en')).toContain('Load (5m): unknown');
  const message = telegramScreenshot();
  const host = message.digest!.sensors[1].data as Parameters<typeof hostDigest>[0];
  Object.assign(host.disk!, { path: '/disk/<b>&', availableBytes: null, totalBytes: null, availablePercent: null });
  host.cpuPercent = null; host.cpuIntervalMs = null;
  const text = humanDigest(message, 'ru', 'UTC');
  expect(text).toContain('Диск · &lt;b&gt;&amp;');
  expect(text).toContain('Доступно: неизвестно / неизвестно\nнеизвестно доступно');
  expect(hostDigest(host, 'en', 'UTC')).toContain('unknown available');
});
