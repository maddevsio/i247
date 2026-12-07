import { expect, it, vi } from 'vitest';
import { supervisionLead } from '../../src/notifications/supervision-digest.js';
import { digestFixture } from '../fixtures/digest-fixture.js';

vi.mock(import('../../src/locales/locale-entries.js'), async loadEntries => {
  const entries = await loadEntries();
  const { messages } = entries.defaultLocale;
  const french = {
    ...entries.defaultLocale,
    messages: {
      ...messages,
      advice: { ...messages.advice, noObservations: 'Aucune observation.' },
    },
  };
  return { ...entries, localeEntries: new Map([...entries.localeEntries, ['fr', french]]) };
});

it('uses one registration to resolve third-locale messages', () => {
  const report = { ...digestFixture().digest!, sensors: [] };
  expect(supervisionLead(report, 'FR-fr', 'UTC')).toContain('Aucune observation.');
});
