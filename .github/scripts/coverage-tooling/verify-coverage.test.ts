import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const verifier = fileURLToPath(new URL('verify-coverage.ts', import.meta.url));
const source = 'src.ts';
const declaration = '<!DOCTYPE coverage SYSTEM "http://cobertura.sourceforge.net/xml/coverage-04.dtd">';
const klass = `<class filename="${source}"/>`;
const xml = `${declaration}<coverage lines-valid="2" lines-covered="1"><packages><package><classes>${klass}</classes></package></packages></coverage>`;

test('verifies only matching, tracked Cobertura evidence at the executable entry point', context => {
  const cwd = mkdtempSync(join(tmpdir(), 'i247-verifier-'));
  context.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const write = (file: string, data: string) => writeFileSync(join(cwd, file), data);

  git('init', '-q');
  write(source, 'export const value = 1;');
  git('add', source);
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.org', 'commit', '-qm', 'source');
  const evidence = { run: '10', attempt: '2', tree: git('rev-parse', 'HEAD^{tree}') };
  write('coverage-summary.json', JSON.stringify({ total: { lines: { total: 2, covered: 1 } } }));
  const run = () => {
    write('output', '');
    return spawnSync(process.execPath, ['--experimental-strip-types', verifier, cwd, '10', '2'], {
      cwd, encoding: 'utf8', env: { ...process.env, GITHUB_OUTPUT: join(cwd, 'output') },
    });
  };
  const reject = (kind = 'mismatched or invalid report evidence') => {
    const result = run();
    assert.equal(result.status, 1);
    assert.match(result.stderr, new RegExp(`Coverage ${kind}\\.`));
    assert.equal(readFileSync(join(cwd, 'output'), 'utf8'), '');
  };

  write('source.json', JSON.stringify(evidence));
  reject('missing report evidence');
  write('cobertura-coverage.xml', xml);
  assert.equal(run().status, 0);
  assert.equal(readFileSync(join(cwd, 'output'), 'utf8'), 'verified=true\n');
  for (const [key, value] of Object.entries({ run: '11', attempt: '1', tree: 'bad' })) {
    write('source.json', JSON.stringify({ ...evidence, [key]: value }));
    reject();
  }
  write('source.json', JSON.stringify(evidence));
  for (const invalid of [
    xml.replace('</coverage>', ''), xml.replace(klass, klass.repeat(2)), xml.replace(klass, ''),
    xml.replace(source, ''), xml.replace(source, 'untracked.ts'), xml.replace('lines-valid="2"', 'lines-valid="3"'),
    xml.replace(declaration, '<!DOCTYPE coverage [<!ENTITY path SYSTEM "file:///private">]>').replace(source, '&path;'),
  ]) {
    write('cobertura-coverage.xml', invalid);
    reject();
  }
});
