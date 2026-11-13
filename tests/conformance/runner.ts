import { checkPayload } from './requests.js';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, chmodSync, symlinkSync, statSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { z } from 'zod';
import { afterAll, expect } from 'vitest';

export type Scenario = {
  verb: string; name: string; kind: 'success' | 'refusal' | 'retry';
  args: string[]; input?: unknown; files?: Record<string, unknown>;
  transport: { args: string[]; stdout: unknown; input?: string; stderr?: string; exit?: number }[];
  links?: Record<string, string>;
  processes?: Record<string, { args: string[]; stdout?: string; files?: Record<string, string>; exit?: number }[]>;
  attempts?: { exit: number; stderr?: string; output?: unknown }[];
  expected: { exit: number; stderr?: string; output?: unknown };
};
// Reuse Node's ordinary module bytecode across binary invocations in this file.
const compilationCache = mkdtempSync(join(tmpdir(), 'i247-conformance-bytecode-'));
afterAll(() => rmSync(compilationCache, { recursive: true, force: true }));
const binary = resolve(process.env.I247_CONFORMANCE_BINARY ?? 'tests/conformance/i247-built');

function launch(args: string[], root: string, input?: unknown) {
  const env = { PATH: `${root}/bin:${process.env.PATH}`, HOME: root, XDG_CACHE_HOME: `${root}/cache`,
    HARNESS_RUNTIME: `${root}/runtime`, NODE_COMPILE_CACHE: compilationCache, I247_CONFORMANCE_ROOT: root, I247_CONFORMANCE_NODE: process.execPath, LANG: 'C.UTF-8' };
  return spawnSync(binary, args, { cwd: root, env, input: input === undefined ? '' : JSON.stringify(input),
    encoding: 'utf8', timeout: 30000, maxBuffer: 8 * 1024 * 1024 });
}

function prepare(root: string, scenario: Scenario) {
  mkdirSync(join(root, 'bin'));
  writeFileSync(join(root, 'bin/gh'), readFileSync('tests/conformance/transport.mjs', 'utf8').replace('#!/usr/bin/node', `#!${process.execPath}`));
  chmodSync(join(root, 'bin/gh'), 0o755);
  writeFileSync(join(root, 'processes.jsonl'), '');
  for (const [command, steps] of Object.entries(scenario.processes ?? {})) {
    writeFileSync(join(root, 'bin', command), readFileSync('tests/conformance/process.mjs', 'utf8').replace('#!/usr/bin/node', `#!${process.execPath}`));
    chmodSync(join(root, 'bin', command), 0o755);
    writeFileSync(join(root, `${command}-steps.json`), JSON.stringify(steps));
  }
  writeFileSync(join(root, 'cursor'), '0');
  writeFileSync(join(root, 'transport.json'), JSON.stringify(scenario.transport));
  writeFileSync(join(root, 'requests.jsonl'), '');
  for (const [name, value] of Object.entries(scenario.files ?? {})) {
    mkdirSync(resolve(root, name, '..'), { recursive: true });
    const info = statSync(root, { bigint: true });
    const text = (typeof value === 'string' ? value : JSON.stringify(value)).replaceAll('$ROOT', root)
      .replaceAll('$FINGERPRINT', [info.dev, info.ino, info.birthtimeNs].join(':'));
    writeFileSync(join(root, name), text);
  }
  for (const [name, target] of Object.entries(scenario.links ?? {})) symlinkSync(target, join(root, name));
}

export function runScenario(scenario: Scenario) {
  const { root, remove } = sandbox();
  try {
    prepare(root, scenario);
    for (const expected of scenario.attempts ?? [scenario.expected]) checkInvocation(scenario, expected, root);
    const requests = readFileSync(join(root, 'requests.jsonl'), 'utf8').trim();
    const actual = requests ? requests.split('\n').map(line => JSON.parse(line)) : [];
    expect(actual.map(request => request.args)).toEqual(scenario.transport.map(step => step.args));
    scenario.transport.forEach((step, index) => {
      if (step.input !== undefined) checkPayload(actual[index].input, step.input);
    });
    expect(Number(readFileSync(join(root, 'cursor'), 'utf8'))).toBe(scenario.transport.length);
    for (const [command, steps] of Object.entries(scenario.processes ?? {})) {
      expect(Number(readFileSync(join(root, `${command}-cursor`), 'utf8'))).toBe(steps.length);
    }
  } finally { remove(); }
}

const schemas = new Map<string, z.ZodType>();
function outputSchema(verb: string, root: string) {
  if (!schemas.has(verb)) {
    const result = launch([verb, '--schema'], root);
    expect(result.status, result.stderr).toBe(0);
    schemas.set(verb, z.fromJSONSchema(JSON.parse(result.stdout).output));
  }
  return schemas.get(verb)!;
}
function checkInvocation(scenario: Scenario, expected: Scenario['expected'], root: string) {
  const result = launch([scenario.verb, ...scenario.args], root, scenario.input);
  expect(result.error).toBeUndefined();
  expect(result.status, result.stderr).toBe(expected.exit);
  if (expected.stderr) expect(result.stderr).toContain(expected.stderr);
  if (expected.stderr?.startsWith('refused:')) expect(result.stderr.match(/^refused: [^\r\n]+$/gm)).toHaveLength(1);
  if (result.stdout.trim()) {
    const output = JSON.parse(result.stdout);
    expect(outputSchema(scenario.verb, root).safeParse(output).success, result.stdout).toBe(true);
    if (expected.output !== undefined) {
      expect(output).toMatchObject(JSON.parse(JSON.stringify(expected.output).replaceAll('$ROOT', root)) as object);
    }
  } else expect(expected.exit).not.toBe(0);
}

export function binaryVerbs() {
  const { root, remove } = sandbox();
  try {
    prepare(root, { verb: 'help', name: 'catalog', kind: 'success', args: [], transport: [], expected: { exit: 0 } });
    const result = launch(['help'], root);
    expect(result.status, result.stderr).toBe(0);
    expect(readFileSync(join(root, 'requests.jsonl'), 'utf8')).toBe('');
    return [...result.stdout.matchAll(/^ {2}i247 ([a-z-]+)/gm)].map(match => match[1]).sort();
  } finally { remove(); }
}

function sandbox() {
  const root = mkdtempSync(join(tmpdir(), 'i247-conformance-'));
  // Keep executable fixtures off /dev/shm (often noexec); only quota ledgers use RAM.
  const cache = existsSync('/dev/shm') ? mkdtempSync('/dev/shm/i247-conformance-') : null;
  if (cache) symlinkSync(cache, join(root, 'cache'));
  return { root, remove: () => {
    rmSync(root, { recursive: true, force: true });
    if (cache) rmSync(cache, { recursive: true, force: true });
  } };
}
