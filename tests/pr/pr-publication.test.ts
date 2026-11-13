import * as ownerPrStatusFixture from '../fixtures/pr-status-fixture.js';
import { execFileSync } from 'node:child_process';
import { expect, it, vi } from 'vitest';
import * as ownerPrObservation from '../../src/pr/pr-observation.js';
import * as ownerPrStatus from '../../src/pr/pr-status.js';


it('preserves prose through update/readback and makes identical retries read-only, including empty bodies', () => {
  const original = ownerPrStatusFixture.prState.current.body!;
  expect(ownerPrStatus.publishReadiness(ownerPrStatusFixture.example(), 16)).toMatchObject({ changed: true, head: ownerPrStatusFixture.candidateSha });
  expect(ownerPrStatusFixture.prState.current.body).toMatch(/^Human introduction\.\n\nClosing notes\.\n/);
  expect(ownerPrStatus.publishReadiness(ownerPrStatusFixture.example(), 16).changed).toBe(false);
  expect(ownerPrStatusFixture.prState.writes).toHaveLength(1);
  ownerPrStatusFixture.prState.current.body = null;
  expect(ownerPrStatus.publishReadiness(ownerPrStatusFixture.example(), 16).changed).toBe(true);
  const section = ownerPrStatus.readinessMarkdown(ownerPrStatusFixture.status());
  const split = section.split('\n');
  expect(ownerPrStatus.replaceReadiness('prefix\n'+section+'\nsuffix', section)).toBe('prefix\n'+section+'\nsuffix');
  for (const malformed of [split[0], split.at(-1)!, section+section, split.at(-1)!+split[0]]) {
    expect(() => ownerPrStatus.replaceReadiness(malformed, section)).toThrow('markers');
  }
  expect(ownerPrStatus.replaceReadiness(original, section).startsWith(original)).toBe(true);
});


it('guards sole account writer and changed preflight facts before any write', () => {
  const config = ownerPrStatusFixture.example(); config.bodyWriter = 'someone-else';
  expect(() => ownerPrObservation.verifyBodyWriter(config)).toThrow('sole body writer');
  expect(ownerPrStatusFixture.prState.writes).toHaveLength(0);
  const implementation = vi.mocked(execFileSync).getMockImplementation()!;
  let pulls = 0;
  vi.mocked(execFileSync).mockImplementation((...args) => {
    if (args[1]![1].endsWith('/pulls/16') && !args[1]!.includes('PATCH') && ++pulls === 2) ownerPrStatusFixture.prState.current.body = 'Concurrent human edit';
    return implementation(...args);
  });
  expect(() => ownerPrStatus.publishReadiness(ownerPrStatusFixture.example(), 16)).toThrow('Publication readback mismatch');
  expect(ownerPrStatusFixture.prState.writes).toHaveLength(1);
});


it('does not silently retry uncertain writes or readback mismatch', () => {
  const implementation = vi.mocked(execFileSync).getMockImplementation()!;
  vi.mocked(execFileSync).mockImplementation((...args) => {
    const value = implementation(...args);
    if (args[1]!.includes('PATCH')) ownerPrStatusFixture.prState.current.head.sha = ownerPrStatusFixture.previousSha;
    return value;
  });
  expect(() => ownerPrStatus.publishReadiness(ownerPrStatusFixture.example(), 16)).toThrow('outcome uncertain');
  expect(ownerPrStatusFixture.prState.writes).toHaveLength(1);
  ownerPrStatusFixture.install(); ownerPrStatusFixture.prState.current = ownerPrStatusFixture.pull();
  vi.mocked(execFileSync).mockImplementation((...args) => {
    const value = implementation(...args);
    if (args[1]!.includes('PATCH')) ownerPrStatusFixture.prState.current.body = 'Concurrent edit after write';
    return value;
  });
  expect(() => ownerPrStatus.publishReadiness(ownerPrStatusFixture.example(), 16)).toThrow('readback mismatch');
  expect(ownerPrStatusFixture.prState.writes).toHaveLength(2);
  vi.mocked(execFileSync).mockImplementation(() => { throw new Error('API unavailable; explicitly retry after reconciliation'); });
  expect(() => ownerPrStatus.publishReadiness(ownerPrStatusFixture.example(), 16)).toThrow('API unavailable');
  expect(ownerPrStatusFixture.prState.writes).toHaveLength(2);
});
