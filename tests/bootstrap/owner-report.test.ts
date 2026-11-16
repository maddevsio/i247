import { expect, it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { showOwnerReport } from '../../src/bootstrap/owner-report.js';
import { cliInput } from '../../src/cli/cli-input.js';
import { runCli } from '../../src/cli/cli.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { assertBudget } from '../fixtures/github-budget.js';

it('preserves saved report facts through text and JSON without observations', async () => {
  const directory = temporaryDirectory('owner-report-');
  const path = join(directory.path, 'snapshot.json');
  const report = { day: '2026-11-13', tasks: [], board: { findings: [{ number: 99, rows: [{ state: 'fixing' }] }] } };
  writeFileSync(path, JSON.stringify(report));
  const writes: string[] = [];
  try {
    for (const format of ['text', 'json']) {
      await assertBudget('saved owner report without observations', () => runCli(['owner-report', '--input-file', path, '--format', format], text => writes.push(text)));
    }
    expect(writes[0]).toBe(writes[1]);
    expect(JSON.parse(writes[0])).toEqual(report);
    expect(() => showOwnerReport(cliInput(['owner-report'], () => {}))).toThrow('requires --input-file');
    writeFileSync(path, '{"day":"yesterday"}');
    expect(() => showOwnerReport(cliInput(['owner-report', '--input-file', path], () => {}))).toThrow();
  } finally { directory.remove(); }
});
