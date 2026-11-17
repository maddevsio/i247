import { expect, it } from 'vitest';
import { hostDigest } from '../../src/notifications/host-digest.js';
import { humanDigest } from '../../src/notifications/human-digest.js';
import { compactDigest } from '../../src/notifications/compact-digest.js';
import { renderSense } from '../../src/sensors/sense-render.js';
import { hostLoadBrief } from '../../src/sensors/host-load.js';
import { telegramScreenshot } from '../fixtures/notifications/telegram-screenshot.js';

it('omits received disk/CPU diagnostics from automatic prose while preserving detailed facts', () => {
  const message = telegramScreenshot();
  const original = JSON.stringify(message);
  const text = humanDigest(message, 'ru', 'Europe/Moscow');
  expect(text).toContain('<b>Ресурсы · Europe/Moscow</b>');
  expect(text).toContain('<b>Задачи · открыто 25</b>');
  expect(text).toContain('могут пересекаться');
  for (const automatic of [text, compactDigest(message.digest!)]) {
    expect(automatic).not.toMatch(/CPU|811448418304|983349346304|8830|2026-11-16T22:26|сброс|reset:/);
  }
  const detailed = renderSense(message.digest!);
  for (const raw of ['/media/blitz/hdd/development/project-24-7', '811448418304 B', '983349346304 B', '8830 ms',
    '2026-11-16T22:26:13.514Z']) expect(detailed).toContain(raw);
  expect(JSON.stringify(message)).toBe(original);
});

it('reports only configured host threshold crossings without claiming unobserved health', () => {
  expect(hostDigest(false, 'en')).toBe('');
  expect(hostDigest(null, 'en')).toBe('');
  expect(hostDigest(true, 'ru')).toBe('Хост\nПревышен настроенный порог; проверьте статус перед вмешательством.');
  expect(hostDigest(true, 'en')).toBe('Host\nConfigured threshold crossed; inspect status before intervention.');
});

it('keeps missing detailed facts unknown and leaves unobserved filesystem values out of automatic prose', () => {
  const message = telegramScreenshot();
  const host = message.digest!.sensors[1].data as Parameters<typeof hostLoadBrief>[0];
  Object.assign(host.disk!, { path: '/disk/<b>&', availableBytes: null, totalBytes: null, availablePercent: null });
  host.cpuPercent = null; host.cpuIntervalMs = null;
  const original = JSON.stringify(message);
  const text = humanDigest(message, 'ru', 'UTC');
  expect(text).not.toContain('/disk');
  expect(text).not.toContain('CPU');
  const detailed = renderSense(message.digest!);
  expect(detailed).toContain('CPU: unknown');
  expect(detailed).toContain('/disk/<b>&');
  expect(JSON.stringify(message)).toBe(original);
});
