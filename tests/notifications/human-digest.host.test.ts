import { expect, it } from 'vitest';
import { humanDigest } from '../../src/notifications/human-digest.js';
import { compactDigest } from '../../src/notifications/compact-digest.js';
import { renderSense } from '../../src/sensors/sense-render.js';
import { hostLoadBrief } from '../../src/sensors/host-load.js';
import { telegramScreenshot } from '../fixtures/notifications/telegram-screenshot.js';

it('renders compact host facts for humans while preserving operational and detailed contracts', () => {
  const message = telegramScreenshot();
  const original = JSON.stringify(message);
  const text = humanDigest(message, 'ru', 'Europe/Moscow');
  expect(text).toContain('<b>Квоты</b>');
  expect(text).toContain('<b>Хост</b>');
  expect(text).toContain('Диск: свободно 811 из 983 ГБ');
  expect(text).toContain('Готовы к работе: неизвестно');
  expect(text).not.toMatch(/могут пересекаться|811448418304|983349346304|8830|2026-11-16T22:26/);
  expect(compactDigest(message.digest!)).not.toMatch(/CPU|811448418304|сброс|reset:/);
  const detailed = renderSense(message.digest!);
  for (const raw of ['/media/blitz/hdd/development/project-24-7', '811448418304 B', '983349346304 B', '8830 ms',
    '2026-11-16T22:26:13.514Z']) expect(detailed).toContain(raw);
  expect(JSON.stringify(message)).toBe(original);
});

it('keeps missing detailed facts unknown and leaves unobserved filesystem values out of automatic prose', () => {
  const message = telegramScreenshot();
  const host = message.digest!.sensors[1].data as Parameters<typeof hostLoadBrief>[0];
  Object.assign(host.disk!, { path: '/disk/<b>&', availableBytes: null, totalBytes: null, availablePercent: null });
  host.cpuPercent = null; host.cpuIntervalMs = null;
  const original = JSON.stringify(message);
  const text = humanDigest(message, 'ru', 'UTC');
  expect(text).not.toContain('/disk');
  expect(text).toContain('CPU: неизвестно');
  const detailed = renderSense(message.digest!);
  expect(detailed).toContain('CPU: unknown');
  expect(detailed).toContain('/disk/<b>&');
  expect(JSON.stringify(message)).toBe(original);
});
