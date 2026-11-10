import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../src/config-file.js';
import { runCli } from '../src/cli.js';
import { observeTask, issueRequirements } from '../src/task-observation.js';
import { projectTaskStatus, taskStatus, taskStatusMarkdown } from '../src/task-status.js';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
const root = 'https://github.com/maddevsio/project-24-7/issues/8';
const now = '2026-11-10T20:10:00Z';
const body = '## Outcome and problem\n\nBounded pilot requirements.\n';
const digest = (text: string) => createHash('sha256').update(text).digest('hex');
const requirements = { algorithm: 'sha256', hash: digest(body), snapshot: body };
const owner = { schemaVersion: 1, owner: 'github-pilot-worker', workCycle: 1 };
const relation = { ...owner, assignmentRequestId: 'existing-assignment' };
const assignment = { ...owner, kind: 'assignment', requestId: 'existing-assignment', issue: root, role: 'implementer', requirements };
function comment(id: number, record: Record<string, unknown>, author = 'blitz-1306') {
  return { id, user: { login: author }, created_at: now, html_url: `${root}#issuecomment-${id}`,
    body: `<!-- project-24-7:${record.kind}:v1 -->\n\`\`\`json\n${JSON.stringify(record)}\n\`\`\`` };
}
const progress = () => ({ ...relation, kind: 'worker-progress', requestId: 'own-progress', revision: 'a'.repeat(40),
  reason: 'Waiting for independent reviewer on PR16; task-status candidate under implementation.',
  next: 'github-pilot-worker supplies task-status candidate; supervisor routes reviewer.', trigger: 'Candidate gate and independent review reply',
  evidence: ['https://github.com/maddevsio/project-24-7/pull/16'],
  slices: [{ issue: 11, phase: 'reported-complete', reason: 'Renderer shipped; review pending.', next: 'Await independent review reply.', trigger: 'Reviewer event' },
    { issue: 12, phase: 'implementing', reason: 'Read-only status under development; lifecycle not delivered.', next: 'Deliver read-only candidate.', trigger: 'Exact candidate gate' }] });
const settings = () => loadConfig('examples/factory.yaml').projects.sample.githubReadiness!;
let currentBody: string | null;
let records: ReturnType<typeof comment>[];
function install() {
  vi.mocked(execFileSync).mockImplementation((_cmd, args) => {
    const endpoint = args![1];
    if (endpoint.includes('/comments')) return JSON.stringify(endpoint.includes('/issues/8/') ? records : []);
    const number = Number(endpoint.split('/').at(-1));
    return JSON.stringify({ number, title: `Issue ${number}`, body: currentBody, html_url: `https://github.com/maddevsio/project-24-7/issues/${number}`, updated_at: now,
      state: 'open', labels: [{ name: 'ready' }] });
  });
}
beforeEach(() => { currentBody = body; records = [comment(1, assignment)]; vi.mocked(execFileSync).mockReset(); install(); });
const status = () => taskStatus(observeTask(settings(), 8));

describe('bounded actionable GitHub task status', () => {
  it('distinguishes assignment from execution and does not treat a ready label or header as proof', () => {
    expect(status()).toMatchObject({ phase: '⏳ pending — assigned; execution unverified', owner: 'github-pilot-worker', cycle: 1,
      requirements: 'Matched — current MAIN snapshot', sourceTimestamp: now, progress: null });
    records = [];
    expect(status()).toMatchObject({ owner: 'Unassigned', phase: '❔ unknown — execution unverified', sourceTimestamp: null });
    const result = projectTaskStatus(settings(), 8);
    const markdown = taskStatusMarkdown(result);
    expect(markdown).toContain('unknown — no canonical progress');
    expect(result.children).toHaveLength(5);
    expect(result.children.every(c => c.owner === 'Unassigned' && c.parentScopedProgress === null)).toBe(true);
    expect(taskStatusMarkdown(projectTaskStatus(settings(), 11))).not.toContain('| #12');
    const portable = settings(); delete portable.pilot;
    expect(projectTaskStatus(portable, 8).children).toEqual([]);
    records = [comment(2, { ...assignment, issue: root+'/wrong' })];
    expect(status).toThrow('different canonical issue');
    records = [comment(1, assignment), comment(2, { ...assignment, requestId: 'second-owner' })];
    expect(status).toThrow('Multiple assignments');
  });

  it('detects MAIN edits, preserves reconciliation history and ignores projected header changes', () => {
    currentBody = 'header not authoritative\n'+body;
    expect(status().requirements).toContain('Matched');
    currentBody += 'New requirements\n';
    expect(status()).toMatchObject({ phase: '⛔ blocked — requirements changed', owner: 'github-pilot-worker', trigger: 'New matching owner/cycle requirements-reconcile record' });
    expect(status().reason).toContain(digest(issueRequirements(currentBody)));
    const snapshot = issueRequirements(currentBody);
    records.push(comment(3, { ...relation, kind: 'requirements-reconcile', requestId: 'explicit-reconciliation', requirements: { ...requirements, hash: digest(snapshot), snapshot } }));
    expect(status().requirements).toContain('Matched');
    expect(status().sourceRefs).toContain(`${root}#issuecomment-3`);
    currentBody = null;
    expect(status).toThrow('lacks canonical');
    expect(() => issueRequirements('no required heading')).toThrow('unknown');
  });

  it('reports owner-declared concrete wait/next/trigger and bounded child blockers without inventing child assignments', () => {
    records.push(comment(2, { ...relation, kind: 'binding-receipt', requestId: 'actual-binding', threadId: 'actual', link: 't3-thread://v2/environment/thread' }), comment(3, progress()));
    const result = projectTaskStatus(settings(), 8);
    expect(result).toMatchObject({ owner: 'github-pilot-worker', thread: 't3-thread://v2/environment/thread',
      sourceTimestamp: now, reason: expect.stringContaining('independent reviewer'), trigger: 'Candidate gate and independent review reply',
      progress: { revision: 'a'.repeat(40), timestamp: now } });
    expect(result.children[1]).toMatchObject({ owner: 'Unassigned', parentOwner: 'github-pilot-worker', trigger: 'Exact candidate gate',
      reason: expect.stringContaining('lifecycle not delivered'), sourceTimestamp: now });
    expect(result.children[2].parentScopedProgress).toBeNull();
    const markdown = taskStatusMarkdown(result);
    for (const expected of ['Wait reason:', 'Next permitted action:', 'Trigger:', now, 'issuecomment-3']) expect(markdown).toContain(expected);
    expect(vi.mocked(execFileSync).mock.calls.every(call => !call[1]!.includes('PATCH'))).toBe(true);
    // Same SHA in a different cycle and foreign owner never supplies current progress.
    records.push(comment(4, { ...progress(), owner: 'someone-else' }), comment(5, { ...progress(), workCycle: 2 }));
    expect(status().sourceRefs.at(-1)).toBe(`${root}#issuecomment-3`);
    records = [comment(3, progress()), comment(10, assignment)];
    expect(status().phase).toContain('execution unverified');
  });

  it('rejects malformed marked records, forged snapshots and kind mismatches while ignoring unrelated/untrusted prose', () => {
    records.push({ ...comment(2, progress()), body: 'ordinary comment, not a record' }, comment(3, progress(), 'untrusted'));
    expect(status().progress).toBeNull();
    const base = comment(4, progress());
    for (const content of [base.body+'\n<!-- project-24-7:assignment:v1 -->', '<!-- project-24-7:assignment:v1 -->', base.body.replace('```json', '```text')]) {
      records = [comment(1, assignment), { ...base, body: content }];
      expect(status).toThrow('Malformed canonical');
    }
    records = [comment(1, { ...assignment, requirements: { ...requirements, hash: '0'.repeat(64) } })];
    expect(status).toThrow('Invalid requirements');
    records = [{ ...base, body: base.body.replace(':worker-progress:', ':assignment:') }];
    expect(status).toThrow('marker/kind mismatch');
    records = [comment(2, { ...progress(), slices: [...progress().slices, progress().slices[0]] })];
    expect(status).toThrow('Duplicate progress');
    vi.mocked(execFileSync).mockReturnValue('{}');
    expect(status).toThrow();
    install();
    const implementation = vi.mocked(execFileSync).getMockImplementation()!;
    vi.mocked(execFileSync).mockImplementation((...args) => args[1]![1].endsWith('/issues/8') ? JSON.stringify({ number: 9, title: '', body, html_url: root, updated_at: now, state: 'open', labels: [] }) : implementation(...args));
    expect(status).toThrow('different issue');
  });

  it('renders task CLI formats and rejects cross-command selectors', () => {
    const args = ['--config', 'examples/factory.yaml', '--project', 'sample', '--issue', '8', '--format', 'json', 'task-status'];
    const writer = vi.fn<(value: string) => void>();
    runCli(args, writer);
    expect(JSON.parse(writer.mock.calls[0][0]).children).toHaveLength(5);
    runCli([...args, '--format', 'markdown'], writer);
    expect(writer.mock.calls[1][0]).toContain('Next permitted action:');
    expect(() => runCli([...args, '--pr', '16'], writer)).toThrow('requires');
    expect(() => runCli(args.filter(v => v !== '--issue' && v !== '8'), writer)).toThrow('requires');
    const mixed = [...args.slice(0, -1), '--pr', '16', 'pr-status'];
    expect(() => runCli(mixed, writer)).toThrow('requires');
    expect(writer).toHaveBeenCalledTimes(2);
  });
});
