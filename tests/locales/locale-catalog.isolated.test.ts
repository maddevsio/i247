import { expect, it, vi } from 'vitest';
import { localeFormatters } from '../../src/locales/locale-formatters.js';
import { supervisionLead } from '../../src/notifications/supervision-digest.js';
import { humanDigest } from '../../src/notifications/human-digest.js';
import { hostLoadHumanBrief } from '../../src/sensors/host-load.js';
import { digestFixture } from '../fixtures/digest-fixture.js';

vi.mock(import('../../src/locales/locale-entries.js'), async loadEntries => {
  const entries = await loadEntries();
  const { messages } = entries.defaultLocale;
  const french = {
    ...entries.defaultLocale,
    messages: {
      ...messages,
      common: { ...messages.common, digest: { ...messages.common.digest, title: 'Bilan' } },
      advice: { ...messages.advice, noObservations: 'Aucune observation.' },
    },
    formatters: localeFormatters('fr'),
  };
  return { ...entries, localeEntries: new Map([...entries.localeEntries, ['fr', french]]) };
});

it('uses one registration to resolve third-locale messages and number formatting', () => {
  expect(humanDigest(digestFixture(), ' fr-CA ', 'UTC')).toContain('<b>Bilan ·');
  const report = { ...digestFixture().digest!, sensors: [] };
  expect(supervisionLead(report, 'FR-fr', 'UTC')).toContain('Aucune observation.');
  expect(hostLoadHumanBrief({ load5: 2.5, cpus: 4 }, 'fr')).toContain('2,5');
});

it.each([
  [' RU-ru ', '2,5', 'Нагрузка за 5 мин'],
  ['en-US', '2.5', 'Load over 5m'],
  ['de-DE', '2.5', 'Load over 5m'],
  ['rus', '2.5', 'Load over 5m'],
])('resolves %s consistently for messages and numeric formatting', (tag, number, label) => {
  expect(hostLoadHumanBrief({ load5: 2.5, cpus: 4 }, tag)).toContain(`${label}: ${number}`);
});
