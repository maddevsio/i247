import { afterAll } from 'vitest';
import { fixtureConfigFile } from './fixture.js';
const fixtureFile = fixtureConfigFile();
afterAll(fixtureFile.remove);
import { readinessForIssue } from '../src/pr-observation.js';
import { execFileSync } from 'node:child_process';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { candidateSha as head, previousSha as other } from './fixture.js';
import { configuration } from './fixture.js';
import { runCli } from '../src/cli.js';
import { github, observePr, verifyBodyWriter, type ReadinessConfig } from '../src/pr-observation.js';
import { prStatus, readinessMarkdown, replaceReadiness, publishReadiness } from '../src/pr-status.js';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));

const prUrl = 'https://github.com/maddevsio/project-24-7/pull/16';
const sample = () => readinessForIssue(configuration().projects.sample.githubReadiness!, 8);
function pull(body: string | null = 'Human introduction.\n\nClosing notes.\n') {
  return { base: { sha: other, ref: 'main' }, draft: true, state: 'open', merged: false, mergeable: true as boolean | null, mergeable_state: 'clean', merge_commit_sha: null, number: 16, body, html_url: prUrl, head: { sha: head }, user: { login: 'writer' } };
}
function check(id = 1, name = 'check', status = 'completed', conclusion: string | null = 'success', revision = head) {
  return { id, name, app: { slug: 'github-actions' }, head_sha: revision, status, conclusion, html_url: `${prUrl}/checks?check_run_id=${id}` };
}
function review(id: number, state: string, login = 'reviewer', revision = head) {
  return { id, state, user: { login }, commit_id: revision, html_url: `${prUrl}#pullrequestreview-${id}` };
}
let current: ReturnType<typeof pull>;
let checks: ReturnType<typeof check>[];
let reviews: ReturnType<typeof review>[];
let writes: string[];
function install() {
  vi.mocked(execFileSync).mockImplementation((_cmd, args, options) => {
    const endpoint = args![1];
    if (endpoint.includes('/compare/')) return JSON.stringify({ behind_by: 0 });
    if (endpoint === 'user') return JSON.stringify({ login: 'blitz-1306' });
    if (args!.includes('PATCH')) {
      const body = JSON.parse(String((options as { input: string }).input)).body;
      writes.push(body);
      current.body = body;
      return '{}';
    }
    if (endpoint.includes('/check-runs')) return JSON.stringify({ total_count: checks.length, check_runs: checks });
    if (endpoint.includes('/issues/')) return JSON.stringify({ body: null, html_url: 'https://github.com/maddevsio/project-24-7/issues/8' });
    if (endpoint.includes('/reviews')) return JSON.stringify(reviews);
    return JSON.stringify(current);
  });
}
beforeEach(() => {
  current = pull(); checks = [check()]; reviews = []; writes = [];
  vi.mocked(execFileSync).mockReset(); install();
});

function status(config: ReadinessConfig = sample()) {
  return prStatus(config, observePr(config, 16));
}

describe('GitHub PR outcome rendering and explicit publisher', () => {
  it('keeps all configured outcomes, unknown cycle/decisions, exact head and self-explanatory native statuses', () => {
    const result = status();
    expect(result.rows.map(r => r.id)).toEqual(sample().outcomes.map(r => r.id));
    expect(result).toMatchObject({ head, cycle: 'unknown', readiness: expect.stringContaining('incomplete') });
    expect(result.rows[1]).toMatchObject({ status: '✅ passed — native CI at this SHA', sha: head });
    expect(result.rows[2].status).toContain('independent review missing');
    expect(result.rows[3].refs).toEqual([]);
    const markdown = readinessMarkdown(result);
    expect(markdown).toContain('cycle unknown');
    expect(markdown).toContain('❔ unknown — independent decision required');
    expect(markdown).not.toMatch(/legend|<details|Статусы/i);
    expect(writes).toEqual([]);
    const hostile = sample();
    hostile.outcomes[0].meaning = '<script>|x\ny&z';
    expect(readinessMarkdown(status(hostile))).toContain('&lt;script&gt;&#124;x y&amp;z');
  });

  it('fails closed on missing, foreign-SHA, running, failed or cancelled CI, selects newest named result', () => {
    const cases = [
      { checks: [], expected: '❔ unknown' },
      { checks: [check(1, 'unrelated')], expected: '❔ unknown' },
      { checks: [check(1, 'check', 'completed', 'success', other)], expected: '❔ unknown' },
      { checks: [check(1, 'check', 'in_progress', null)], expected: '⏳ pending' },
      { checks: [check(1, 'check', 'completed', 'failure')], expected: '❌ failed' },
      { checks: [check(1, 'check', 'completed', 'cancelled')], expected: '❌ failed' },
      { checks: [check(1, 'check', 'completed', 'failure'), check(2)], expected: '✅ passed' },
    ];
    for (const item of cases) {
      checks = item.checks;
      expect(status().rows[1].status).toContain(item.expected);
    }
    checks = [{ ...check(), app: { slug: 'untrusted-provider' } }];
    expect(status().rows[1].status).toContain('unknown');
    const configured = sample(); configured.requiredChecks.push('security');
    expect(status(configured).rows[1].status).toContain('unknown');
  });

  it('ignores author, foreign revision and comments, respects latest independent review without inventing cycle acceptance', () => {
    reviews = [review(1, 'APPROVED', 'writer'), review(2, 'APPROVED', 'old', other), review(3, 'COMMENTED')];
    expect(status().rows[2].status).toContain('missing');
    reviews.push(review(4, 'CHANGES_REQUESTED'));
    expect(status().rows[2]).toMatchObject({ status: '⛔ blocked — reviewer requests changes', owner: 'reviewer' });
    reviews.push(review(6, 'APPROVED'), review(5, 'CHANGES_REQUESTED'));
    expect(status().rows[2].status).toContain('cycle freshness unverified');
    const unordered = observePr(sample(), 16);
    unordered.reviews.reverse();
    expect(prStatus(sample(), unordered).rows[2].status).toContain('pending');
    reviews.push(review(7, 'DISMISSED'));
    expect(status().rows[2].status).toContain('pending');
  });

  it('preserves prose through update/readback and makes identical retries read-only, including empty bodies', () => {
    const original = current.body!;
    expect(publishReadiness(sample(), 16)).toMatchObject({ changed: true, head });
    expect(current.body).toMatch(/^Human introduction\.\n\nClosing notes\.\n/);
    expect(publishReadiness(sample(), 16).changed).toBe(false);
    expect(writes).toHaveLength(1);
    current.body = null;
    expect(publishReadiness(sample(), 16).changed).toBe(true);
    const section = readinessMarkdown(status());
    const split = section.split('\n');
    expect(replaceReadiness('prefix\n'+section+'\nsuffix', section)).toBe('prefix\n'+section+'\nsuffix');
    for (const malformed of [split[0], split.at(-1)!, section+section, split.at(-1)!+split[0]]) {
      expect(() => replaceReadiness(malformed, section)).toThrow('markers');
    }
    expect(replaceReadiness(original, section).startsWith(original)).toBe(true);
  });

  it('guards sole account writer and changed preflight facts before any write', () => {
    const config = sample(); config.bodyWriter = 'someone-else';
    expect(() => verifyBodyWriter(config)).toThrow('sole body writer');
    expect(writes).toHaveLength(0);
    const implementation = vi.mocked(execFileSync).getMockImplementation()!;
    let pulls = 0;
    vi.mocked(execFileSync).mockImplementation((...args) => {
      if (args[1]![1].endsWith('/pulls/16') && !args[1]!.includes('PATCH') && ++pulls === 2) current.body = 'Concurrent human edit';
      return implementation(...args);
    });
    expect(() => publishReadiness(sample(), 16)).toThrow('Publication readback mismatch');
    expect(writes).toHaveLength(1);
  });

  it('does not silently retry uncertain writes or readback mismatch', () => {
    const implementation = vi.mocked(execFileSync).getMockImplementation()!;
    vi.mocked(execFileSync).mockImplementation((...args) => {
      const value = implementation(...args);
      if (args[1]!.includes('PATCH')) current.head.sha = other;
      return value;
    });
    expect(() => publishReadiness(sample(), 16)).toThrow('outcome uncertain');
    expect(writes).toHaveLength(1);
    install(); current = pull();
    vi.mocked(execFileSync).mockImplementation((...args) => {
      const value = implementation(...args);
      if (args[1]!.includes('PATCH')) current.body = 'Concurrent edit after write';
      return value;
    });
    expect(() => publishReadiness(sample(), 16)).toThrow('readback mismatch');
    expect(writes).toHaveLength(2);
    vi.mocked(execFileSync).mockImplementation(command => { if (command === 'flock') return ''; throw new Error('API unavailable; explicitly retry after reconciliation'); });
    expect(() => publishReadiness(sample(), 16)).toThrow('API unavailable');
    expect(writes).toHaveLength(2);
  });

  it('rejects malformed/truncated native responses and bounds review pagination', () => {
    vi.mocked(execFileSync).mockReturnValue('not JSON');
    expect(() => github('user')).toThrow();
    vi.mocked(execFileSync).mockReturnValue('{}');
    expect(() => observePr(sample(), 16)).toThrow();
    install(); current.number = 99;
    expect(() => observePr(sample(), 16)).toThrow('different PR');
    current = pull();
    const implementation = vi.mocked(execFileSync).getMockImplementation()!;
    vi.mocked(execFileSync).mockImplementation((...args) => args[1]![1].includes('/check-runs') ? JSON.stringify({ total_count: 101, check_runs: checks }) : implementation(...args));
    expect(() => observePr(sample(), 16)).toThrow('Incomplete CI');
    install(); reviews = Array.from({ length: 100 }, (_, i) => review(i, 'COMMENTED'));
    expect(() => observePr(sample(), 16)).toThrow('exceeds 1000 records');
    expect(vi.mocked(execFileSync).mock.calls.at(-1)![1]![1]).toContain('page=10');
  });

  it('delivers CLI markdown/json read-only and explicit publication while rejecting all unsafe selectors', () => {
    const args = ['--config', fixtureFile.path, '--project', 'sample', '--pr', '16', '--issue', '8', '--format', 'markdown'];
    const output: string[] = [];
    const write = (text: string) => { output.push(text); };
    runCli([...args, 'pr-status'], write);
    expect(output.pop()).toContain('PR #16');
    const jsonArgs = args.map(v => v === 'markdown' ? 'json' : v);
    runCli([...jsonArgs, 'pr-status'], write);
    expect(JSON.parse(output.pop()!).head).toBe(head);
    runCli([...jsonArgs, '--role', 'implementer', '--session', 'builder', 'pr-status-update'], write);
    expect(JSON.parse(output.pop()!).changed).toBe(true);
    for (const flag of ['--config', '--project', '--pr']) {
      const broken = args.slice(); broken.splice(broken.indexOf(flag), 2);
      expect(() => runCli([...broken, 'pr-status'], write)).toThrow('requires');
    }
    for (const bad of ['0', '-1', '1;echo stolen', '9007199254740992']) {
      expect(() => runCli([...args, '--pr', bad, 'pr-status'], write)).toThrow();
    }
    for (const extra of [['--db', '/forbidden'], ['--role', 'coordinator'], ['--session', 'forged'], ['extra']]) {
      expect(() => runCli([...args, ...extra, 'pr-status'], write)).toThrow();
    }
    for (const format of ['invalid', '']) expect(() => runCli([...args, '--format', format, 'pr-status'], write)).toThrow();
    runCli([...args.filter(v => v !== 'markdown' && v !== '--format'), 'pr-status'], write);
    expect(output.pop()).toContain('next:');
    expect(() => runCli([...args, '--project', 'constructor', 'pr-status'], write)).toThrow('no configured');
    expect(output).toEqual([]);
  });
});

it('prioritizes behind-base instructions and keeps absent ancestry unknown', () => {
  const original = vi.mocked(execFileSync).getMockImplementation()!;
  vi.mocked(execFileSync).mockImplementation((...args) => String(args[1]![1]).includes('/compare/') ? JSON.stringify({ behind_by: 2 }) : original(...args));
  expect(status()).toMatchObject({ wait: 'behind main — Implementer', next: 'merge origin/main and resolve conflicts; rerun CI, task-result' });
  current.base.ref = 'release';
  expect(status().next).toBe('merge origin/release and resolve conflicts; rerun CI, task-result');
  delete (current as { base?: unknown }).base;
  expect(status().wait).toContain('Base ancestry unknown');
  current.state = 'closed';
  expect(status().wait).not.toContain('Base ancestry unknown');
});

it.each([
  [false, 'clean', '⚠ conflicts with main'],
  [true, 'dirty', '⚠ conflicts with main'],
  [true, 'behind', 'behind main'],
  [null, 'unknown', 'mergeability unknown'],
  [true, 'unknown', 'mergeability unknown'],
] as const)('projects native PR integration %s/%s without granting readiness', (mergeable, mergeable_state, message) => {
  Object.assign(current, { mergeable, mergeable_state });
  const result = status();
  expect(result.wait).toContain(message);
  expect(result.blockers[0].criterion).toContain(message);
  expect(readinessMarkdown(result)).toContain(message);
});
