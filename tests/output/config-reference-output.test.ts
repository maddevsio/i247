import { afterEach, expect, it, vi } from 'vitest';
import { runCli } from '../../src/cli/cli.ts';
import { jsonFileFixture } from '../fixtures/input/json-file.js';
import { runSynchronousCli } from '../fixtures/input/synchronous-cli.js';

afterEach(() => { vi.restoreAllMocks(); });

function run(...args: string[]) {
  const write = vi.fn<(text: string) => void>();
  runSynchronousCli(['config', 'reference', ...args], write);
  expect(write).toHaveBeenCalledOnce();
  return String(write.mock.calls[0][0]);
}

it('renders compact text and Markdown without configuration, store reads, or raw JSON Schema', async () => {
  const [configFile, tracked, store] = await Promise.all([
    import('../../src/config/config-file.ts'), import('../../src/config/tracked-config.ts'),
    import('../../src/config/operational-store.ts'),
  ]);
  const load = vi.spyOn(configFile, 'loadConfig');
  const read = vi.spyOn(tracked, 'readTrackedConfig');
  const operational = vi.spyOn(store, 'readOperational');
  const text = run('--config', '/unavailable/config.yaml');
  const md = run('--format', 'md');
  expect(run('--format', 'markdown')).toBe(md);
  expect(run('--format', 'brief')).toBe(text);
  expect(text).toContain('Key\tType\tDefault\tOperational\tDescription');
  expect(text).toContain('ci.runners\tinteger\t1\tyes\tAvailable CI runner count.');
  expect(md).toContain('| Key | Type | Default | Operational | Description |');
  expect(md).toContain('string \\| object');
  expect(md).toContain('[Example: i247.bootstrap.yaml](https://github.com/maddevsio/i247/blob/main/i247.bootstrap.yaml)');
  for (const output of [text, md]) expect(output).not.toMatch(/\$schema|additionalProperties|"properties"/);
  expect(load).not.toHaveBeenCalled();
  expect(read).not.toHaveBeenCalled();
  expect(operational).not.toHaveBeenCalled();
});

it.each([['--format', 'json'], ['--key', 'ci.runners'], ['--value', '3'], ['--role', 'coordinator']])('rejects reference options %j', (...args) => {
  expect(() => run(...args)).toThrow('schema-valid');
});

it('rejects removed HTML reference output through flags and JSON requests', () => {
  const request = jsonFileFixture({ command: 'reference', format: 'html' });
  const write = vi.fn<(text: string) => void>();
  try {
    expect(() => run('--format', 'html')).toThrow('Output format must be');
    expect(() => runCli(['config', '--input', request.path], write)).toThrow('schema-valid');
    expect(write).not.toHaveBeenCalled();
  } finally { request.remove(); }
});
