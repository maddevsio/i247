import { expect, it } from 'vitest';
import { scopedConfigFile } from '../fixtures/fixture.js';

const fixtureFile = scopedConfigFile();

it('main executes the same CLI entry and writes one bootstrap document', async () => {
  const { vi } = await import('vitest');
  const previous = process.argv;
  process.argv = ['node','src/main.ts','--format','json','--config', fixtureFile.path,'--role','implementer','briefing'];
  const write = vi.spyOn(process.stdout,'write').mockReturnValue(true);
  try { await import('../../src/main.js'); expect(JSON.parse(String(write.mock.calls[0][0])) as unknown).toHaveProperty('role', 'implementer'); }
  finally { process.argv=previous;write.mockRestore(); }
});
