import { expect, it } from 'vitest';
import { capacityHtml } from '../../src/capacity/render-html-capacity.js';
import * as capacity from '../../src/capacity/capacity-schema.js';
import { throttleSchema } from '../../src/config/throttle-schema.js';
import { htmlTabs } from '../../src/output/html-tabs.js';
import { runInNewContext } from 'node:vm';

it('uses configured descending thresholds, preserves unknowns, and renders credits and banked resets', () => {
  const snapshot = capacity.capacityResultSchema.parse({ source: 'builtin', status: 'available', reason: null, observed_at: null, freshness: 'fresh', cached: false, products: [] });
  const thresholds = [{ id: 'low', belowPercent: 30, recoverPercent: 40 }, { id: 'empty', belowPercent: 5, recoverPercent: 10, strategy: 'stop' }];
  const policy = throttleSchema.parse({ providers: { codex: { windows: [{ windowMinutes: 300, thresholds }] } }, github: { core: { thresholds }, graphql: { thresholds } } });
  for (const remaining of [null, 0, 10, 30]) {
    const quota = { status: 'available', freshness: 'live', age_seconds: 0, reason: null, source: null, observed_at: null, ordinary_usage_allowed: true,
      resets: { available_count: 2, expires_at: ['2026-11-15T12:00:00Z'] },
      pools: [{ windows: [{ window_minutes: 300, used_percent: null, remaining_percent: remaining, resets_at: null, state: 'open' }], credits: { unlimited: true, has_credits: true } }] };
    const data = capacity.capacityResultSchema.parse({ ...snapshot, github: { remaining: remaining ?? 0, limit: 100, resets_at: '2026-11-15T12:00:00Z' }, products: [{ product: 'codex', quota }] });
    const source = capacityHtml(data, policy, 0);
    expect(source).toContain(`fill="var(--${remaining === null ? 'muted-foreground' : remaining < 5 ? 'destructive' : remaining < 30 ? 'warning' : 'success'})"`);
    expect(source).toContain('Banked resets: 2'); expect(source).toContain('credits: unlimited');
    expect(source).not.toMatch(/Snapshot facts|<pre>/);
    for (const credits of [null, { unlimited: false, has_credits: true, balance: 12 }, { unlimited: null, has_credits: true }, { unlimited: false, has_credits: false }, { unlimited: null, has_credits: null }]) {
      const adjusted = structuredClone(data); adjusted.products[0].quota.pools[0].credits = credits;
      expect(capacityHtml(adjusted, undefined, 0)).toContain('credits:');
    }
    data.products[0].quota.pools = [];
    expect(capacityHtml(data, policy, 0)).toContain('No quota windows observed');
  }
  expect(capacityHtml(snapshot, undefined, 0)).toContain('No provider quotas observed');
});

it('enhances visible panels with selectable tabs and arrow, home and end keyboard navigation', () => {
  const source = htmlTabs([{ title: 'Summary', content: 'First' }, { title: 'Details', content: 'Second' }]);
  expect(source).not.toMatch(/<section[^>]*hidden/);
  const panels = [{ hidden: false, setAttribute() {} }, { hidden: false, setAttribute() {} }];
  const tabs = panels.map((_, i) => ({ tabIndex: 0, selected: '', focused: false, handlers: {} as Record<string, (event: { key: string; preventDefault(): void }) => void>,
    setAttribute(_key: string, value: string) { this.selected = value; }, getAttribute() { return String(i); }, focus() { this.focused = true; },
    addEventListener(key: string, handler: (event: { key: string; preventDefault(): void }) => void) { this.handlers[key] = handler; } }));
  const list = { hidden: true };
  runInNewContext(source.split('<script>')[1].split('</script>')[0], { document: { querySelectorAll: () => tabs, querySelector: () => list, getElementById: (id: string) => id === 'tabs-view' ? { querySelectorAll: () => tabs, querySelector: () => list } : panels[Number(id)] } });
  expect(list.hidden).toBe(false); expect(panels.map(panel => panel.hidden)).toEqual([false, true]);
  tabs[1].handlers.click({ key: '', preventDefault() {} });
  expect(panels.map(panel => panel.hidden)).toEqual([true, false]);
  for (const key of ['ArrowRight', 'ArrowLeft', 'Home', 'End', 'Escape']) tabs[0].handlers.keydown({ key, preventDefault() {} });
  expect(tabs[1].selected).toBe('true'); expect(tabs[1].focused).toBe(true);
});
