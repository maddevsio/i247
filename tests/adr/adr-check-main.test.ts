import { afterEach, expect, it, vi } from 'vitest';
import { validateAdrCatalog } from '../../src/adr/adr-catalog.ts';
import { runAdrCheck } from '../../src/adr/adr-check.ts';
vi.mock('../../src/adr/adr-catalog.ts', () => ({ validateAdrCatalog: vi.fn() }));
afterEach(() => { vi.restoreAllMocks(); process.exitCode = 0; });

it('runs the gate from the entry point and prints the validated count', async () => {
  vi.mocked(validateAdrCatalog).mockReturnValue(16);
  const output = vi.spyOn(console, 'log').mockImplementation(() => {});
  await import('../../src/adr/adr-check-main.ts');
  expect(output).toHaveBeenCalledWith('ADR catalog: 16 records valid');
  expect(validateAdrCatalog).toHaveBeenCalledWith('docs/adr', false);
});

it('writes an index on request and reports failures as one-line diagnostics', () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  runAdrCheck(true);
  expect(validateAdrCatalog).toHaveBeenCalledWith('docs/adr', true);
  vi.mocked(validateAdrCatalog).mockImplementation(() => { throw new Error('file.md:2: rule\nmore'); });
  const output = vi.spyOn(console, 'error').mockImplementation(() => {});
  runAdrCheck(false);
  expect(output).toHaveBeenCalledWith('file.md:2: rule more');
  expect(process.exitCode).toBe(1);
});
