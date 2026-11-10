import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';

it('emits compact Markdown alone through the real read-only Make command and reuses current dist', () => {
  const bin = fs.mkdtempSync(join(tmpdir(), 'status-gh-bin-'));
  fs.writeFileSync(join(bin, 'gh'), `#!/usr/bin/env node
if (process.argv.includes('PATCH')) throw new Error('Read-only command attempted a write');
const endpoint = process.argv[3];
const number = Number(endpoint.match(/issues\\/(\\d+)/)[1]);
const value = endpoint.includes('/comments') ? [] : {
 number, title: 'Unassigned slice', body: 'No assignment', state: 'open',
 html_url: 'https://github.com/maddevsio/project-24-7/issues/' + number,
 updated_at: '2026-11-10T20:00:00Z', labels: [{ name: 'ready' }]
};
process.stdout.write(JSON.stringify(value));
`, { mode: 0o755 });
  try {
    const output = execFileSync('make', ['-s', '--no-print-directory', '-C', process.cwd(), 'task-status', 'ISSUE=8', 'FORMAT=markdown'], {
      encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}` }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    expect(output.startsWith('# Issue #8 — ❔ unknown')).toBe(true);
    expect(output).not.toMatch(/npm run|Entering directory|Leaving directory|ExperimentalWarning/);
    expect(output).toContain('**Owner:** Unassigned');
    expect(fs.readdirSync(bin)).toEqual(['gh']);
    execFileSync('make', ['-q', '--no-print-directory', 'dist/main.js'], { stdio: 'pipe' });
  } finally {
    fs.rmSync(bin, { recursive: true });
  }
}, 30000);
