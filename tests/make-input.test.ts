import { literalText } from './literal-text.js';
import { spawnSync } from 'node:child_process';
import * as files from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi, afterEach } from 'vitest';
import { makeTextValues } from '../src/make-input.js';
import { runCli } from '../src/cli.js';
import { temporaryDirectory } from './temp-directory.js';

afterEach(() => vi.unstubAllEnvs());

it('reads only text for the selected command and rejects unrelated commands', () => {
  expect(makeTextValues('task-result', {})).toEqual({ summary: '' });
  expect(makeTextValues('task-new', {})).toEqual({ title: '' });
  expect(() => makeTextValues(undefined, {})).toThrow('--make-env requires');
  vi.stubEnv('TITLE', 'literal title');
  expect(() => runCli(['--make-env', 'task-new'], () => {})).toThrow('task-new requires');
  vi.stubEnv('SUMMARY', 'literal summary');
  expect(() => runCli(['--make-env', 'task-result'], () => {})).toThrow('Verb requires');
});

it.each([undefined, literalText])('transports literal Make input without Make expansion or shell execution with STATE %s', state => {
  const temp = temporaryDirectory('literal-make-');
  try {
    files.copyFileSync('Makefile', join(temp.path, 'Makefile'));
    files.mkdirSync(join(temp.path, 'scripts'));
    files.writeFileSync(join(temp.path, 'scripts/install-dependencies.sh'), 'exit 0\n');
    files.mkdirSync(join(temp.path, 'bin'));
    const text = literalText;
    files.writeFileSync(join(temp.path, 'bin/node'), `#!${process.execPath}
process.stdout.write(JSON.stringify({args:process.argv.slice(2), summary:process.env.SUMMARY, title:process.env.TITLE, role:process.env.ROLE, session:process.env.SESSION})+'\\n');
`, { mode: 0o755 });
    const result = spawnSync('make', ['-s', '--no-print-directory', 'task-start', 'task-result', 'task-new', 'task-edit', 'review', 'decide', 'board', 'task-cleanup', 'finding', 'CLASS=race', 'ROW=2', 'STATUS=fixing', `PROBLEM=${text}`, 'FOUND_IN=#142', 'FIXED_BY=#1', 'ROLE=coordinator', 'SESSION=worker', `PROJECT=${text}`, `CHECKOUT=${text}`, 'ISSUE=8', 'PR=17', `SUMMARY=${text}`, `TITLE=${text}`, `INPUT=${text}`, `NOTES=${text}`, ...(state === undefined ? [] : [`STATE=${state}`])], {
      cwd: temp.path, encoding: 'utf8', env: { ...process.env, CONFIG: undefined, FORMAT: undefined, PATH: `${temp.path}/bin:${process.env.PATH}` },
    });
    expect(result.status, result.stderr).toBe(0);
    const rows = result.stdout.trim().split('\n').map(line => JSON.parse(line));
    expect(rows).toHaveLength(9);
    for (const row of rows) {
      expect(row.summary).toBe(text);
      expect(row.title).toBe(text);
      const args = row.args as string[];
      expect(args[args.indexOf('--config') + 1]).toBe('examples/factory.yaml');
      expect(args[args.indexOf('--format') + 1]).toBe('text');
      if (['task-start', 'task-result', 'review', 'decide', 'task-cleanup'].includes(args.at(-1)!)) expect(args[args.indexOf('--checkout') + 1]).toBe(text);
      else expect(args).not.toContain('--checkout');
      if (args.includes('--state')) expect(args[args.indexOf('--state') + 1]).toBe(state ?? 'auto');
      for (const flag of ['--input-file', '--notes', '--project']) if (args.includes(flag)) expect(args[args.indexOf(flag) + 1]).toBe(text);
    }
    const findingArgs = rows[8].args as string[];
    expect(findingArgs[findingArgs.indexOf('--title') + 1]).toBe(text);
    expect(findingArgs[findingArgs.indexOf('--class') + 1]).toBe('race');
    expect(findingArgs[findingArgs.indexOf('--row') + 1]).toBe('2');
    expect(findingArgs[findingArgs.indexOf('--status') + 1]).toBe('fixing');
    expect(findingArgs[findingArgs.indexOf('--problem') + 1]).toBe(text);
    expect(findingArgs[findingArgs.indexOf('--fixed-by') + 1]).toBe('#1');
    expect(rows[2].args[rows[2].args.indexOf('--found-in') + 1]).toBe('#142');
    const cleanup = rows[7].args as string[];
    for (const [flag, value] of [['--role', 'coordinator'], ['--session', 'worker'], ['--issue', '8']]) expect(cleanup[cleanup.indexOf(flag) + 1]).toBe(value);
    expect(cleanup.at(-1)).toBe('task-cleanup');
    expect(cleanup).not.toContain('--pr');
    expect(makeTextValues('task-result', { SUMMARY: rows[1].summary })).toEqual({ summary: text });
    expect(makeTextValues('task-new', { TITLE: rows[2].title })).toEqual({ title: text });
    const gates = spawnSync('make', ['-s', '--no-print-directory', 'ci-check', 'PHASE=gates'], {
      cwd: temp.path, encoding: 'utf8', env: { ...process.env, ROLE: undefined, SESSION: undefined, MAKEFLAGS: '', MFLAGS: '', PATH: `${temp.path}/bin:${process.env.PATH}` },
    });
    expect(gates.status, gates.stderr).toBe(0);
    const gateInput = JSON.parse(gates.stdout);
    expect(gateInput.args.at(-1)).toBe('gates');
    expect(gateInput.role).toBeUndefined();
    expect(gateInput.session).toBeUndefined();
    expect(files.existsSync(join(temp.path, 'INJECTED'))).toBe(false);
  } finally { temp.remove(); }
});
