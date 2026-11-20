import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import { expect, it, vi } from 'vitest';
import { commandFields } from '../../src/cli/command-schema.js';
import { runCli } from '../../src/cli/cli.js';
import { jsonFileFixture } from '../fixtures/input/json-file.js';
import { mainOutput } from '../fixtures/input/main-output.js';

it('rejects standalone HTML formats in flags and JSON requests before output', () => {
  const write = vi.fn<(text: string) => void>();
  for (const command of ['capacity', 'board', 'github-inventory']) {
    expect(commandFields(command).format.safeParse('html').success).toBe(false);
    expect(() => runCli([command, '--format', 'html'], write)).toThrow('Output format must be');
  }
  const request = jsonFileFixture({ format: 'html' });
  try {
    expect(() => runCli(['github-inventory', '--input', request.path], write)).toThrow('schema-valid');
    expect(write).not.toHaveBeenCalled();
  } finally { request.remove(); }
});

it('omits the retired report from help and schema and uses the ordinary unknown-command refusal', async () => {
  const run = mainOutput();
  expect((await run('help')).stdout).not.toContain('owner-report');
  const help = await run('help', '--format', 'json');
  expect(help.exit).toBe(0);
  expect(JSON.parse(help.stdout)).toHaveProperty('commands', expect.not.arrayContaining([expect.objectContaining({ name: 'owner-report' })]));
  for (const flags of [[], ['--schema'], ['--help']]) {
    const unknown = await run('unknown-verb', ...flags);
    expect(unknown).toMatchObject({ exit: 2, stdout: '', stderr: asymmetric.stringContaining('refused: Unknown command') });
    expect(await run('owner-report', ...flags)).toEqual(unknown);
  }
});
