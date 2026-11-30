import { writeT3WorkflowJournal } from '../workflow-implementation/journal.js';
import { fixtureResponder } from './responder.js';
import { checkPayload } from './requests.js';
import { operationalRows } from './operational.js';
import { readTrackedConfig } from '../../../src/config/tracked-config.js';
import { execFile, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, chmodSync, symlinkSync, statSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { z } from 'zod';
import { afterAll, expect } from 'vitest';
import { recordedOutputSchema } from './registry.js';

export type Scenario = {
  verb: string; name: string; kind: 'success' | 'refusal' | 'retry';
  args: string[]; input?: unknown; files?: Record<string, unknown>;
  transport: { args: string[]; stdout: unknown; input?: string; stderr?: string; exit?: number; headers?: boolean }[];
  modes?: Record<string, number>;
  links?: Record<string, string>;
  processes?: Record<string, { args: string[]; stdout?: string; files?: Record<string, string>; exit?: number }[]>;
  t3Journal?: { runId: string; workflow: string; status: string };
  before?: string[][];
  attempts?: Scenario['expected'][];
  expected: { exit: number; stderr?: string; output?: unknown; operational?: {
    config: string; project: string; overrides?: { key: string; value: unknown; source: string }[];
  } };
};
// Reuse Node's ordinary module bytecode across binary invocations in this file.
const compilationCache = mkdtempSync(join(tmpdir(), 'i247-conformance-bytecode-'));
const timings = { cli_spawns: 0, cli_wall_ms: 0, fixture_calls: 0, fixture_response_ms: 0, fixture_node_spawns: 0 };
afterAll(() => {
  process.stdout.write(`${JSON.stringify({ conformance_processes: timings })}\n`);
  rmSync(compilationCache, { recursive: true, force: true });
});
const binary = resolve(process.env.I247_CONFORMANCE_BINARY ?? 'tests/fixtures/conformance/i247-built');

function processOptions(root: string) {
  const env = { TMPDIR: tmpdir(), PATH: `${root}/bin`, HOME: root, XDG_CACHE_HOME: `${root}/cache`,
    HARNESS_RUNTIME: `${root}/runtime`, NODE_COMPILE_CACHE: compilationCache, I247_CONFORMANCE_ROOT: root, I247_CONFORMANCE_NODE: process.execPath, NODE_OPTIONS: `--import=${resolve('tests/fixtures/conformance/process.mjs')}`, LANG: 'C.UTF-8' };
  return { cwd: root, env, encoding: 'utf8' as const, timeout: 30000, maxBuffer: 8 * 1024 * 1024 };
}

function launch(args: string[], root: string, input?: unknown) {
  timings.cli_spawns++;
  const started = performance.now();
  return new Promise<{ status: number | null; error?: Error; stdout: string; stderr: string }>(done => {
    const child = execFile(binary, args, processOptions(root), (error, stdout, stderr) => {
      timings.cli_wall_ms += Math.round(performance.now() - started);
      const exited = typeof error?.code === 'number';
      const processStatus = error ? null : 0;
      done({ status: exited ? error.code as number : processStatus, error: exited ? undefined : error ?? undefined, stdout, stderr });
    });
    child.stdin!.end(input === undefined ? '' : JSON.stringify(input));
  });
}

function prepare(root: string, scenario: Scenario) {
  if (scenario.t3Journal) {
    const run = { ...scenario.t3Journal, parentRunId: null };
    writeT3WorkflowJournal(join(root, '.t3'), [{ run, steps: [] }], run.runId);
  }
  mkdirSync(join(root, 'bin'));
  for (const tool of ['cat', 'dirname']) symlinkSync(`/usr/bin/${tool}`, join(root, 'bin', tool));
  // The scheduler uses the real kernel lock inside this sandbox. Keep the rest of PATH isolated.
  if (scenario.verb === 'schedule' && process.platform === 'linux') symlinkSync('/usr/bin/flock', join(root, 'bin', 'flock'));
  writeFileSync(join(root, 'bin/gh'), readFileSync('tests/fixtures/conformance/client', 'utf8'));
  chmodSync(join(root, 'bin/gh'), 0o755);
  writeFileSync(join(root, 'processes.jsonl'), '');
  for (const [command, steps] of Object.entries(scenario.processes ?? {})) {
    writeFileSync(join(root, 'bin', command), readFileSync('tests/fixtures/conformance/client', 'utf8'));
    chmodSync(join(root, 'bin', command), 0o755);
    writeFileSync(join(root, `${command}-steps.json`), JSON.stringify(steps));
  }
  writeFileSync(join(root, 'cursor'), '0');
  writeFileSync(join(root, 'transport.json'), JSON.stringify(scenario.transport).replaceAll('$ROOT', root));
  writeFileSync(join(root, 'requests.jsonl'), '');
  for (const [name, value] of Object.entries(scenario.files ?? {})) {
    mkdirSync(resolve(root, name, '..'), { recursive: true });
    const info = statSync(root, { bigint: true });
    const text = (typeof value === 'string' ? value : JSON.stringify(value)).replaceAll('$ROOT', root)
      .replaceAll('$FINGERPRINT', [info.dev, info.ino, info.birthtimeNs].join(':'));
    writeFileSync(join(root, name), text);
  }
  for (const [name, mode] of Object.entries(scenario.modes ?? {})) chmodSync(join(root, name), mode);
  for (const [name, target] of Object.entries(scenario.links ?? {})) symlinkSync(target, join(root, name));
}

const recordedRequest = z.object({ args: z.array(z.string()), input: z.string() });
const emittedSchema = z.object({ output: z.union([z.boolean(), z.record(z.string(), z.unknown())]) });
const operationalOutput = z.object({
  values: z.array(z.object({ key: z.string(), value: z.unknown(), source: z.string() })),
});

export async function runScenario(scenario: Scenario, schema?: z.ZodType) {
  const { root, remove } = sandbox();
  let stop: (() => void) | undefined;
  try {
    prepare(root, scenario);
    stop = fixtureResponder(root, elapsed => { timings.fixture_calls++; timings.fixture_response_ms += Math.round(elapsed); });
    for (const args of scenario.before ?? []) {
      const prepared = await launch(args, root);
      expect(prepared.error).toBeUndefined();
      expect(prepared.status, prepared.stderr).toBe(0);
    }
    for (const expected of scenario.attempts ?? [scenario.expected]) await checkInvocation(scenario, expected, root, schema);
    const requests = readFileSync(join(root, 'requests.jsonl'), 'utf8').trim();
    const actual = requests ? requests.split('\n').map(line => recordedRequest.parse(JSON.parse(line))) : [];
    expect(actual.map(request => request.args)).toEqual(scenario.transport.map(step => step.args));
    scenario.transport.forEach((step, index) => {
      if (step.input !== undefined) checkPayload(actual[index].input, step.input.replaceAll('$ROOT', root));
    });
    expect(Number(readFileSync(join(root, 'cursor'), 'utf8'))).toBe(scenario.transport.length);
    for (const [command, steps] of Object.entries(scenario.processes ?? {})) {
      expect(Number(readFileSync(join(root, `${command}-cursor`), 'utf8'))).toBe(steps.length);
    }
  } finally { stop?.(); remove(); }
}

const schemas = new Map<string, z.ZodType>();
async function outputSchema(verb: string, root: string) {
  if (!schemas.has(verb)) {
    const result = await launch([verb, '--schema'], root);
    expect(result.status, result.stderr).toBe(0);
    const declared = emittedSchema.parse(JSON.parse(result.stdout)).output;
    // oxlint-disable-next-line zod/no-function-scoped-schema -- Compile the actual CLI output schema once per verb.
    schemas.set(verb, z.fromJSONSchema(declared));
  }
  return schemas.get(verb)!;
}
async function checkInvocation(scenario: Scenario, expected: Scenario['expected'], root: string, schema?: z.ZodType) {
  const result = await launch([scenario.verb, ...scenario.args], root, scenario.input);
  expect(result.error).toBeUndefined();
  expect(result.status, result.stderr).toBe(expected.exit);
  if (expected.stderr) expect(result.stderr).toContain(expected.stderr);
  if (expected.stderr?.startsWith('refused:')) expect(result.stderr.match(/^refused: [^\r\n]+$/gm)).toHaveLength(1);
  if (result.stdout.trim()) {
    const output: unknown = JSON.parse(result.stdout);
    if (!schema) {
      expect(recordedOutputSchema(scenario.verb).safeParse(output).success, result.stdout).toBe(true);
    }
    expect((schema ?? await outputSchema(scenario.verb, root)).safeParse(output).success, result.stdout).toBe(true);
    if (expected.output !== undefined) {
      expect(output).toMatchObject(JSON.parse(JSON.stringify(expected.output).replaceAll('$ROOT', root)) as object);
    }
    if (expected.operational) {
      const reference = await launch(['config', 'reference', '--format', 'text'], root);
      expect(reference.status, reference.stderr).toBe(0);
      const { config, overrides } = expected.operational;
      const fixture = readTrackedConfig(join(root, config));
      const byKey = (left: { key: string }, right: { key: string }) => left.key.localeCompare(right.key);
      expect(operationalOutput.parse(output).values.sort(byKey)).toEqual(operationalRows(reference.stdout, fixture, overrides).sort(byKey));
    }
  } else expect(expected.exit).not.toBe(0);
}

export function binaryVerbs() {
  const { root, remove } = sandbox();
  try {
    prepare(root, { verb: 'help', name: 'catalog', kind: 'success', args: [], transport: [], expected: { exit: 0 } });
    const result = spawnSync(binary, ['help'], processOptions(root));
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
