import * as ownerPrStatusFixture from '../fixtures/pr-status-fixture.js';
import { execFileSync } from 'node:child_process';
import { expect, it, vi } from 'vitest';
import * as ownerCli from '../../src/cli/cli.js';
import * as ownerPrObservation from '../../src/pr/pr-observation.js';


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


it('delivers CLI markdown/json read-only and explicit publication while rejecting all unsafe selectors', () => {
  const args = ['--config', ownerPrStatusFixture.fixtureFile.path, '--project', 'example', '--pr', '16', '--issue', '8', '--format', 'markdown'];
  const output: string[] = [];
  const write = (text: string) => { output.push(text); };
  ownerCli.runCli([...args, 'pr-status'], write);
  expect(output.pop()).toContain('PR #16');
  const jsonArgs = args.map(v => v === 'markdown' ? 'json' : v);
  ownerCli.runCli([...jsonArgs, 'pr-status'], write);
  expect(JSON.parse(output.pop()!).head).toBe(ownerPrStatusFixture.candidateSha);
  ownerCli.runCli([...jsonArgs, '--role', 'implementer', '--session', 'builder', 'pr-status-update'], write);
  expect(JSON.parse(output.pop()!).changed).toBe(true);
  for (const flag of ['--config', '--project', '--pr']) {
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
  ownerCli.runCli([...args.filter(v => v !== 'markdown' && v !== '--format'), 'pr-status'], write);
  expect(output.pop()).toContain('next:');
  expect(() => ownerCli.runCli([...args, '--project', 'constructor', 'pr-status'], write)).toThrow('no configured');
  expect(output).toEqual([]);
});
