import { expect, it } from 'vitest';
import { runCli } from '../../src/cli/cli.js';
import { ownerReportFixture } from '../fixtures/output/owner-report.js';
import { operationalScenario } from '../fixtures/operational-config-fixture.js';
import { assertBudget } from '../fixtures/github-budget.js';

it('preserves saved report facts through text and JSON without observations', async () => {
  const fixture = ownerReportFixture();
  const config = operationalScenario('github-variables');
  const writes: string[] = [];
  try {
    for (const format of ['text', 'json']) {
      await assertBudget('saved owner report without observations', () => runCli(['owner-report', '--default-config', config.file, '--input-file', fixture.path, '--format', format], text => writes.push(text)));
    }
    expect(writes[0]).toBe(writes[1]);
    expect(JSON.parse(writes[0])).toEqual(fixture.report);
  } finally { fixture.remove(); }
});

it('refuses a missing snapshot and invalid saved report facts', () => {
  const fixture = ownerReportFixture();
  try {
    expect(() => runCli(['owner-report'], () => {})).toThrow('requires schema-valid input');
    fixture.write({ day: 'yesterday' });
    expect(() => runCli(['owner-report', '--input-file', fixture.path], () => {})).toThrow();
  } finally { fixture.remove(); }
});
