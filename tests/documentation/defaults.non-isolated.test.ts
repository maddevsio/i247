import { expect, it, vi } from 'vitest';
import { refreshDefaults } from '../../tools/documentation/defaults.ts';
it('locates malformed, unknown and missing-default selectors without rewriting', () => {
  const report = vi.fn<Parameters<typeof refreshDefaults>[2]>();
  for (const source of ['<!-- defaults:start x -->', '<!-- defaults:end -->', '<!-- defaults:start x -->\na\n<!-- defaults:end -->']) {
    expect(refreshDefaults(source, false, report)).toBe(source);
  }
  expect(report.mock.calls.map(call => call[1]).join()).toContain('Malformed');
  expect(report.mock.calls.map(call => call[1]).join()).toContain('No schema default');
});
