import { expect, it } from 'vitest';
import { fixtureFile, mainProcessFixture } from '../fixtures/main-fixture.js';


it.each(['review', 'decide'])('reports oversized %s notes through the real entry point without GitHub access', command => {
  const directory = mainProcessFixture('oversize-notes-');
  const notes = directory.file('notes.md', 'x'.repeat(16001));
  const result = directory.run(['--quiet', '--config', fixtureFile.path, '--project', 'example', '--role', 'reviewer', '--session', 'test', '--issue', '8', '--pr', '17', '--verdict', 'approve', '--notes', notes, command], { cwd: process.cwd(), env: { PATH: '' }, encoding: 'utf8', timeout: 30000 });
  expect(result.status).toBe(2);
  expect(result.stdout).toBe('');
  expect(result.stderr).toBe('refused: NOTES limit is 16000 characters; actual length 16001; next: shorten NOTES to the limit and link detailed evidence\ngithub calls: 0 (writes 0) · REST 0 · GraphQL 0 · graphql points: 0\n');
  directory.remove();
}, 35000);
