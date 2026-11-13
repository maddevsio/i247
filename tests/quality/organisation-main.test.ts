import { expect, it } from 'vitest';

it('executes the organisation entry point against the repository', async () => {
  await expect(import('../../src/quality/organisation-main.ts')).resolves.toBeDefined();
});
