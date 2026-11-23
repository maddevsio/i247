import * as ownerPrStatusFixture from '../fixtures/pr-status-fixture.js';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import * as ci from '../../src/ci/ci.js';
import * as occupancy from '../../src/ci/ci-occupancy.js';
import { shellCommands } from '../../src/documentation/shell.js';
import { nativeCiEvidence } from '../fixtures/ci-evidence.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { execFileSync } from 'node:child_process';
import { expect, it, vi } from 'vitest';
import { z } from 'zod';
import * as ownerCli from '../../src/cli/cli.js';
import * as ownerPrObservation from '../../src/pr/pr-observation.js';

const configDocumentSchema = z.record(z.string(), z.unknown());
const nextActionSchema = z.object({ next: z.string() });
const blockedPrSchema = z.object({ blockers: z.array(nextActionSchema).min(1) });
const prCheckSchema = z.object({ ci: nextActionSchema });


it('rejects malformed/truncated native responses and bounds review pagination', () => {
  vi.mocked(execFileSync).mockReturnValue('not JSON');
  expect(() => ownerPrObservation.github('user')).toThrow();
  vi.mocked(execFileSync).mockReturnValue('{}');
  expect(() => ownerPrObservation.observePr(ownerPrStatusFixture.example(), 16)).toThrow();
  ownerPrStatusFixture.install(); ownerPrStatusFixture.prState.current.number = 99;
  expect(() => ownerPrObservation.observePr(ownerPrStatusFixture.example(), 16)).toThrow('different PR');
  ownerPrStatusFixture.prState.current = ownerPrStatusFixture.pull();
  const implementation = vi.mocked(execFileSync).getMockImplementation()!;
  vi.mocked(execFileSync).mockImplementation((...args) => args[1]![1].includes('/check-runs') ? JSON.stringify({ total_count: 101, check_runs: ownerPrStatusFixture.prState.checks }) : implementation(...args));
  expect(() => ownerPrObservation.observePr(ownerPrStatusFixture.example(), 16)).toThrow('Incomplete CI');
  ownerPrStatusFixture.install(); ownerPrStatusFixture.prState.reviews = Array.from({ length: 100 }, (_, i) => ownerPrStatusFixture.review(i, 'COMMENTED'));
  expect(() => ownerPrObservation.observePr(ownerPrStatusFixture.example(), 16)).toThrow('exceeds 1000 records');
  expect(vi.mocked(execFileSync).mock.calls.at(-1)![1]![1]).toContain('page=10');
});


it('delivers CLI markdown/json read-only and explicit publication while rejecting all unsafe selectors', async () => {
  const args = ['--config', ownerPrStatusFixture.fixtureFile.path, '--pr', '16', '--issue', '8', '--format', 'markdown'];
  const output: string[] = [];
  const write = (text: string) => { output.push(text); };
  await ownerCli.runCli([...args, 'pr-status'], write);
  expect(output.pop()).toContain('PR #16');
  const jsonArgs = args.map(v => v === 'markdown' ? 'json' : v);
  await ownerCli.runCli([...jsonArgs, 'pr-status'], write);
  expect(JSON.parse(output.pop()!) as unknown).toHaveProperty(['head'], ownerPrStatusFixture.candidateSha);
  await ownerCli.runCli([...jsonArgs, '--role', 'implementer', '--session', 'builder', 'pr-status-update'], write);
  expect(JSON.parse(output.pop()!) as unknown).toHaveProperty(['changed'], true);
  for (const flag of ['--config', '--pr']) {
    const broken = args.slice(); broken.splice(broken.indexOf(flag), 2);
    expect(() => ownerCli.runCli([...broken, 'pr-status'], write)).toThrow('requires');
  }
  for (const bad of ['0', '-1', '1;echo stolen', '9007199254740992']) {
    expect(() => ownerCli.runCli([...args, '--pr', bad, 'pr-status'], write)).toThrow();
  }
  for (const extra of [['--summary', '/forbidden'], ['--role', 'coordinator'], ['--session', 'forged'], ['extra']]) {
    expect(() => ownerCli.runCli([...args, ...extra, 'pr-status'], write)).toThrow();
  }
  for (const format of ['invalid', '']) expect(() => ownerCli.runCli([...args, '--format', format, 'pr-status'], write)).toThrow();
  await ownerCli.runCli([...args.filter(v => v !== 'markdown' && v !== '--format'), 'pr-status'], write);
  expect(output.pop()).toContain('next:');
  expect(() => ownerCli.runCli([...args, '--project', 'constructor', 'pr-status'], write)).toThrow("Unknown option '--project'");
  expect(output).toEqual([]);
});

it('keeps PR CI hints on the selected installation when another config is discovered from cwd', async () => {
  const alpha = temporaryDirectory('pr-hint-alpha-');
  const beta = ownerPrStatusFixture.fixtureFile.path;
  const cwd = process.cwd();
  const alternate = configDocumentSchema.parse(JSON.parse(readFileSync(beta, 'utf8')));
  writeFileSync(join(alpha.path, 'i247.yaml'), JSON.stringify({ ...alternate, id: 'alpha' }));
  Object.assign(ownerPrStatusFixture.prState.current.head, { ref: 'feature' });
  const evidence = { ...nativeCiEvidence(), status: 'pending' as const, jobs: [] };
  const observe = vi.spyOn(ci, 'ciSnapshot').mockReturnValue(evidence);
  const occupied = vi.spyOn(occupancy, 'ciOccupancyReport').mockReturnValue({});
  let output = '';
  const write = (text: string) => { output = text; };
  const common = ['--config', beta, '--pr', '16', '--issue', '8', '--format', 'json'];
  try {
    process.chdir(alpha.path);
    await ownerCli.runCli(['pr-status', ...common], write);
    const readHint = blockedPrSchema.parse(JSON.parse(output)).blockers[0].next;
    expect(() => ownerCli.runCli(['pr-check', ...common, '--role', 'implementer', '--session', 'builder'], write)).toThrow('Delivery blocked');
    const checkHint = prCheckSchema.parse(JSON.parse(output)).ci.next;
    for (const hint of [readHint, checkHint]) {
      const [argv] = shellCommands(hint.slice(hint.indexOf('i247 ci-status')));
      expect(argv.slice(0, 4)).toEqual(['i247', 'ci-status', '--config', beta]);
      await ownerCli.runCli([...argv.slice(1), '--default-config', alpha.path, '--format', 'json'], write);
      expect(observe.mock.lastCall?.[1].project).toBe('example');
    }
    observe.mockReturnValue({ ...evidence, status: 'no-run', run: null, reason: 'no_matching_run' });
    await ownerCli.runCli(['pr-status', ...common], write);
    expect(blockedPrSchema.parse(JSON.parse(output)).blockers[0].next).toContain(`i247 ci-dispatch --config '${beta}'`);
  } finally { process.chdir(cwd); observe.mockRestore(); occupied.mockRestore(); alpha.remove(); }
});
