import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';


it('prints one migration diagnostic for the retired supervisor role', () => {
  const result = spawnSync(process.execPath, ['dist/main.js', '--quiet', 'briefing', '--role', 'root'], { encoding: 'utf8' });
  expect(result.status).toBe(2);
  expect(result.stdout).toBe('');
  expect(result.stderr).toBe('refused: Role root was renamed; use supervisor\ngithub calls: 0 (writes 0) · REST 0 · GraphQL 0 · graphql points: 0\n');
});
