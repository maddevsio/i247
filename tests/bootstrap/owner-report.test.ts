import { expect, it } from 'vitest';
import * as files from 'node:fs';
import * as paths from 'node:path';
import * as cli from '../../src/cli/cli.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { assertBudget } from '../fixtures/github-budget.js';

it('preserves saved report facts through text and JSON without observations', async () => {
  const directory = temporaryDirectory('owner-report-');
  const path = paths.join(directory.path, 'snapshot.json');
  const report = { day: '2026-11-13', tasks: [], board: { findings: [{ number: 99, rows: [{ state: 'fixing' }] }] } };
  files.writeFileSync(path, JSON.stringify(report));
  const writes: string[] = [];
  try {
    for (const format of ['text', 'json']) {
      await assertBudget('saved owner report without observations', () => cli.runCli(['owner-report', '--input-file', path, '--format', format], text => writes.push(text)));
    }
    expect(writes[0]).toBe(writes[1]);
    expect(JSON.parse(writes[0])).toEqual(report);
    expect(() => cli.runCli(['owner-report'], () => {})).toThrow('requires schema-valid input');
    files.writeFileSync(path, '{"day":"yesterday"}');
    expect(() => cli.runCli(['owner-report', '--input-file', path], () => {})).toThrow();
  } finally { directory.remove(); }
});
