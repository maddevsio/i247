import { expect, it, vi } from 'vitest';
import { commandFields } from '../../src/cli/command-schema.js';
import { runCli } from '../../src/cli/cli.js';
import { jsonFileFixture } from '../fixtures/input/json-file.js';

it('rejects standalone HTML formats in flags and JSON requests before output', () => {
  const write = vi.fn();
  for (const command of ['capacity', 'board', 'owner-report', 'github-inventory']) {
    expect(commandFields(command).format.safeParse('html').success).toBe(false);
    expect(() => runCli([command, '--format', 'html'], write)).toThrow('Output format must be');
  }
  const request = jsonFileFixture({ format: 'html' });
  try {
    expect(() => runCli(['github-inventory', '--input', request.path], write)).toThrow('schema-valid');
    expect(write).not.toHaveBeenCalled();
  } finally { request.remove(); }
});
