import { execFile } from 'node:child_process';
import { chmodSync, copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import { temporaryDirectory } from './fixtures/temp-directory.js';
import { fixtureResponder } from './fixtures/conformance/responder.js';

it('keeps fixture processes strict across calls, inputs, outputs, exits and working directories', async () => {
  const temp = temporaryDirectory('fixture-client-');
  const root = temp.path;
  const save = (name: string, value: unknown) => writeFileSync(join(root, name), JSON.stringify(value));
  save('transport.json', [{ args: ['api', 'write'], input: '{"body":"old"}', stdout: { body: 'old' }, stderr: 'warning', exit: 2 }]);
  writeFileSync(join(root, 'cursor'), '0');
  writeFileSync(join(root, 'requests.jsonl'), '');
  save('git-steps.json', [{ args: ['*'], stdout: '$ROOT:$CWD', files: { '$ROOT/$LAST': '$CWD' } }, { args: [], stdout: 'empty' }]);
  const stop = fixtureResponder(root);
  const call = (command: string, args: string[], input = '') => new Promise<{ code: number; stdout: string; stderr: string }>(done => {
    const path = join(root, command);
    copyFileSync(resolve('tests/fixtures/conformance/client'), path);
    chmodSync(path, 0o755);
    const child = execFile(path, args, { cwd: root, env: { ...process.env, I247_CONFORMANCE_ROOT: root }, timeout: 5000 }, (error, stdout, stderr) => {
      done({ code: error ? Number(error.code) : 0, stdout, stderr });
    });
    child.stdin!.end(input);
  });
  try {
    expect(await call('gh', ['api', 'write'], '{"body":"new"}')).toEqual({ code: 2, stdout: '{"body":"new"}', stderr: 'warning' });
    expect(JSON.parse(readFileSync(join(root, 'requests.jsonl'), 'utf8'))).toEqual({ args: ['api', 'write'], input: '{"body":"new"}' });
    expect(await call('gh', ['unknown'])).toEqual({ code: 99, stdout: '', stderr: 'Unexpected fixture request 1\n' });
    expect(await call('git', ['output'])).toEqual({ code: 0, stdout: `${root}:${root}`, stderr: '' });
    expect(readFileSync(join(root, 'output'), 'utf8')).toBe(root);
    expect(await call('git', [])).toEqual({ code: 0, stdout: 'empty', stderr: '' });
    expect(await call('git', ['extra'])).toEqual({ code: 99, stdout: '', stderr: 'Unexpected git request 2: ["extra"]\n' });
    expect(readFileSync(join(root, 'git-cursor'), 'utf8')).toBe('2');
  } finally { stop(); temp.remove(); }
});

vi.mock('node:fs', async original => {
  const actual = await original<typeof import('node:fs')>();
  return { ...actual, readdirSync: vi.fn(actual.readdirSync) };
});

it('keeps scenario registration, smoke scheduling and publications stable under reversed discovery', async () => {
  const actual = await vi.importActual<typeof fs>('node:fs');
  const before = await import('./fixtures/conformance/data.js');
  const registry = await import('./fixtures/conformance/registry.js');
  const scenarios = before.readScenarios();
  const order = (value: typeof registry) => ({ groups: Object.entries(value.groups),
    schemas: Object.keys(value.schemas), publications: value.publications });
  vi.mocked(fs.readdirSync).mockImplementation(((...args: Parameters<typeof fs.readdirSync>) =>
    actual.readdirSync(...args).reverse()) as typeof fs.readdirSync);
  vi.resetModules();
  try {
    const reversed = await import('./fixtures/conformance/data.js');
    expect(reversed.readScenarios()).toEqual(scenarios);
    expect(order(await import('./fixtures/conformance/registry.js'))).toEqual(order(registry));
  } finally { vi.mocked(fs.readdirSync).mockImplementation(actual.readdirSync); }
});
