import { expect, it, vi } from 'vitest';
import * as executable from '../../../src/ade/orca/executable.js';
import { readOrcaProviderUsage } from '../../../src/ade/orca/provider-usage.js';

it('refuses to read accounts when no trusted Orca executable is registered', async () => {
  const command = vi.spyOn(executable, 'orcaExecutable').mockReturnValue(undefined);
  try {
    await expect(readOrcaProviderUsage()).rejects.toThrow('Orca account CLI unavailable');
  } finally { command.mockRestore(); }
});
