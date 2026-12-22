import { testConfigFile } from '../fixtures/config-file.js';
import { expect, it } from 'vitest';
import { invokeMain } from '../fixtures/main-fixture.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

it.each(['review', 'decide'])('reports oversized %s notes through the real entry point without GitHub access', async command => {
  const directory = temporaryDirectory('oversize-notes-');
  const notes = join(directory.path, 'notes.md');
  writeFileSync(notes, 'x'.repeat(16001));
  const result = await invokeMain(['--quiet', '--config', testConfigFile().path, '--role', 'reviewer', '--session', 'test', '--issue', '8', '--pr', '17', '--verdict', 'approve', '--notes', notes, command]);
  expect(result.status).toBe(2);
  expect(result.stdout).toBe('');
  expect(result.stderr).toBe('refused: NOTES limit is 16000 characters; actual length 16001; next: shorten NOTES to the limit and link detailed evidence\ngithub calls: 0 (writes 0) · REST 0 · GraphQL 0 · graphql points: 0\n');
  directory.remove();
}, 35000);

it('reports an invalid review issue selector with valid decision text', async () => {
  const result = await invokeMain(['review', '--role', 'reviewer', '--session', 'test', '--issue', '0', '--pr', '17', '--verdict', 'approve', '--text', 'Checked']);
  expect(result.status).toBe(2);
  expect(result.stderr).toContain('issue: must be a positive integer within the safe integer range');
});
