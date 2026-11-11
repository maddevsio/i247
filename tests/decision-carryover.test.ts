import { describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
import { decisionCarryover } from '../src/decision-carryover.js';
import { loadConfig } from '../src/config-file.js';
import { parseConfig } from '../src/config.js';
const approved = 'a'.repeat(40), head = 'b'.repeat(40), base = 'c'.repeat(40), oldBase = 'd'.repeat(40);
const candidate = { approved, head, base, root: '/target/notetaker' };
function boundary(options: { parents?: string; ancestor?: string; mergeBase?: string; after?: string; before?: string; resolution?: string } = {}) {
  return vi.fn((args: string[]): string => {
    if (args.includes('--remerge-diff')) return options.resolution ?? '';
    if (args[0] === 'show') return options.parents ?? `${approved} ${base}`;
    if (args[0] === 'merge-base') {
      if (args[1] === base) return options.ancestor ?? base;
      return options.mergeBase ?? (args[1] === approved ? oldBase : base);
    }
    return args.at(-2) === oldBase ? options.before ?? 'same patch' : options.after ?? 'same patch';
  });
}
describe('decision carry-over', () => {
  it('carries a proven base merge with equal task patches', () => {
    expect(decisionCarryover(candidate, boundary())).toEqual({ carry: true, reason: 'unchanged task patch', from: approved });
  });
  it('keeps current revisions and honors opt-out before comparison', () => {
    const git = boundary();
    expect(decisionCarryover({ ...candidate, head: approved }, git).carry).toBe(true);
    expect(decisionCarryover({ ...candidate, enabled: false }, git).reason).toBe('disabled');
    expect(git).not.toHaveBeenCalled();
  });
  it('rejects malformed revisions and changed task commits', () => {
    expect(decisionCarryover({ ...candidate, head: 'main' }, boundary()).reason).toBe('invalid revision');
    for (const parents of [approved, `${approved} invalid`]) expect(decisionCarryover(candidate, boundary({ parents })).reason).toBe('task commits changed');
    expect(decisionCarryover(candidate, boundary({ ancestor: oldBase })).reason).toBe('non-base merge');
    expect(decisionCarryover(candidate, boundary({ mergeBase: 'invalid' })).reason).toBe('invalid merge base');
  });
  it('provides exact narrow commands for changed and empty patches', () => {
    for (const options of [{ after: 'different 111' }, { before: '' }]) {
      expect(decisionCarryover(candidate, boundary(options))).toEqual({ carry: false, reason: 'resolution changed task patch', recheck: `git range-diff ${oldBase}..${approved} ${base}..${head}` });
    }
  });
  it('rejects edited merges even when their final patch is unchanged', () => {
    expect(decisionCarryover(candidate, boundary({ resolution: 'edited merge' }))).toEqual({ carry: false, reason: 'resolution changed task patch', recheck: `git range-diff ${oldBase}..${approved} ${base}..${head}; git show --remerge-diff ${head}` });
  });
  it('uses the bounded Git process by default', () => {
    vi.mocked(execFileSync).mockImplementation(() => { throw new Error('unavailable'); });
    expect(decisionCarryover(candidate).reason).toBe('git evidence unavailable');
    vi.mocked(execFileSync).mockReturnValue('single-parent');
    expect(decisionCarryover(candidate).reason).toBe('task commits changed');
    expect(execFileSync).toHaveBeenCalledWith('git', ['show', '-s', '--format=%P', head], { cwd: '/target/notetaker', encoding: 'utf8', input: undefined, timeout: 30000, stdio: ['pipe', 'pipe', 'pipe'] });
  });
  it('fails closed when Git fails', () => {
    expect(decisionCarryover({ ...candidate, root: undefined }).reason).toBe('git evidence unavailable');
    expect(decisionCarryover(candidate, () => { throw new Error('missing object'); })).toEqual({ carry: false, reason: 'git evidence unavailable' });
  });
});

it('defaults carry-over per decision and permits an explicit opt-out', () => {
  const config = loadConfig('examples/factory.yaml');
  const readiness = config.projects.sample.githubReadiness!;
  for (const enabled of [undefined, true, false]) {
    const decisions = { review: { roles: ['reviewer'], criterion: 'TASK-REVIEW', carryOverOnBaseMerge: enabled } };
    const parsed = parseConfig({ ...config, projects: { sample: { ...config.projects.sample, githubReadiness: { ...readiness, decisions } } } });
    expect(parsed.projects.sample.githubReadiness!.decisions!.review!.carryOverOnBaseMerge).toBe(enabled ?? true);
  }
});
