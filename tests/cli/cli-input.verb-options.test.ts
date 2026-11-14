import { expect, it } from 'vitest';
import { cliInput } from '../../src/cli/cli-input.js';
import { invokeMain } from '../fixtures/main-fixture.js';

it.each([['adr', '--since', 'bogus'], ['--since', 'bogus', 'adr'], ['briefing', '--since=bogus']])('keeps new verb options out of existing commands: %j', async (...args) => {
  const result = await invokeMain(args);
  expect(result.status).toBe(2);
  expect(result.stdout).toBe('');
  expect(result.stderr).toContain("Unknown option '--since'");
});

it.each([['conflict-hotspots', '--since', '1d'], ['--since', '1d', 'conflict-hotspots']])('recognizes owned flags on either side of their verb: %j', (...args) => {
  expect(cliInput(args, () => {}).values.since).toBe('1d');
});

it('refuses the retired implementation verb with its replacement', () => {
  expect(() => cliInput(['task-result'], () => {})).toThrow('use i247 task-impl');
});
