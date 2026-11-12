import { commandReceipt, finishCommand } from '../src/command-receipt.js';
import { dependencyHeader as header } from './dependency-fixture.js';
import * as taskOutput from '../src/output/task-status.js';
import { readinessForIssue } from '../src/pr-observation.js';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../src/config-file.js';
import { runCli } from '../src/cli.js';
import { observeTask, issueRequirements } from '../src/task-observation.js';
import { projectTaskStatus, taskStatus, taskStatusMarkdown } from '../src/task-status.js';
import { taskBrief } from '../src/task-brief.js';
import { replaceBodyState } from '../src/github-body.js';
import * as githubFixtures from './github-fixture.js';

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
  requirementsHash: requirements.hash,
  reason: 'Waiting for independent reviewer on PR16; task-status candidate under implementation.',
  next: 'github-pilot-worker supplies task-status candidate; supervisor routes reviewer.', trigger: 'Candidate gate and independent review reply',
  evidence: ['https://github.com/maddevsio/project-24-7/pull/16'],
  slices: [{ issue: 11, phase: 'reported-complete', reason: 'Renderer shipped; review pending.', next: 'Await independent review reply.', trigger: 'Reviewer event' },
    { issue: 12, phase: 'implementing', reason: 'Read-only status under development; lifecycle not delivered.', next: 'Deliver read-only candidate.', trigger: 'Exact candidate gate' }] });
const settings = () => readinessForIssue(loadConfig('examples/factory.yaml').projects['project-24-7'].githubReadiness!, 8);
let currentBody: string | null;
let nativeState: 'open' | 'closed';
let records: ReturnType<typeof comment>[];
let childRecords: Map<number, ReturnType<typeof comment>[]>;
let childBodies: Map<number, string>;
function install() {
  vi.mocked(execFileSync).mockImplementation((_cmd, args) => {
    const endpoint = args![1];
    if (endpoint.includes('/pulls/')) return JSON.stringify({ head: { sha: 'a'.repeat(40) }, state: 'open', merged: false });
    const number = Number(endpoint.match(/\/issues\/(\d+)/)![1]);
    if (endpoint.includes('/comments')) return JSON.stringify(number === 8 ? records : childRecords.get(number) ?? []);
    return JSON.stringify({ number, title: `Issue ${number}`, body: childBodies.get(number) ?? currentBody, html_url: `https://github.com/maddevsio/project-24-7/issues/${number}`, updated_at: now,
      state: nativeState, labels: [{ name: 'ready' }] });
  });
}
beforeEach(() => { childRecords = new Map(); childBodies = new Map(); currentBody = body; nativeState = 'open'; records = [comment(1, assignment)]; vi.mocked(execFileSync).mockReset(); install(); });
const status = () => taskStatus(observeTask(settings(), 8));

describe('bounded actionable GitHub task status', () => {
  it('does not treat legacy reports as current after reconciliation without a matching hash', () => {
    const changed = body + 'Changed requirements.\n';
    const reconciled = { ...relation, kind: 'requirements-reconcile', requestId: 'reconciled', requirements: { algorithm: 'sha256', hash: digest(changed), snapshot: changed } };
    currentBody = changed;
    for (const hash of [undefined, requirements.hash, digest(changed)]) {
      records = [comment(1, assignment), comment(2, { ...progress(), requirementsHash: hash }), comment(3, reconciled)];
      const projected = projectTaskStatus(settings(), 8);
      const brief = taskBrief(projected, { project: 'project-24-7', config: 'examples/factory.yaml' });
      if (hash === digest(changed)) {
        expect(projected.progress?.revision).toBe('a'.repeat(40));
        expect(brief.reason).toContain('Waiting for independent reviewer');
      } else {
        expect(projected.progress).toBeNull();
        expect(projected.phase).toContain('unknown');
        expect(brief.revision).toBeNull();
        expect(brief.reason).toContain('unverified');
        expect(brief.next).not.toContain('supervisor routes reviewer');
      }
    }
  });
  it('retains reported facts and retry guidance through a failed publication projection', () => {
    const state = githubFixtures.canonicalState();
    state.progress = { sha: 'a'.repeat(40), requirementsHash: state.requirements.hash, at: now, reason: 'Blocked on security review', next: 'Request review', trigger: 'Review reply', evidence: [], slices: [] };
    state.requests = [{ id: 'result-request', digest: 'b'.repeat(64), publication: { pr: 17, sha: 'a'.repeat(40), workCycle: 1, status: 'pending', error: 'Publication uncertain' } }];
    currentBody = replaceBodyState(githubFixtures.canonicalText, state);
    const config = settings();
    const result = projectTaskStatus(config, 8);
    const brief = taskBrief(result, { project: 'project-24-7', config: 'examples/factory.yaml' });
    expect(brief.reason).toContain('publication failed or uncertain');
    expect(brief.next).toContain('result-request');
    expect(brief.reported).toMatchObject({ reason: 'Blocked on security review', next: 'Request review', trigger: 'Review reply' });
  });
  it('retains attributed worker facts when requirements have changed', () => {
    records.push(comment(3, { ...progress(), reason: 'Blocked on security review', next: 'Request review', trigger: 'Review reply' }));
    currentBody = body + 'Changed requirements.\n';
    const brief = taskBrief(projectTaskStatus(settings(), 8), { project: 'project-24-7', config: 'examples/factory.yaml' });
    expect(brief.reason).toContain('requirements hash');
    expect(brief.reported).toMatchObject({ reason: 'Blocked on security review', next: 'Request review', trigger: 'Review reply', requirementsCurrent: false });
  });
  it('keeps reconciled old reports stale and unknown provenance unknown through every status override', () => {
    const state = githubFixtures.canonicalState();
    const oldHash = state.requirements.hash;
    const newText = githubFixtures.canonicalText + 'Changed requirements.\n';
    state.requirements = { algorithm: 'sha256', hash: digest(newText), snapshot: newText };
    state.progress = { sha: 'a'.repeat(40), requirementsHash: oldHash, at: now, reason: 'Blocked on dependency', next: 'Ask owner', trigger: 'Owner reply', evidence: [], slices: [] };
    const config = settings();
    for (const closed of [false, true]) {
      nativeState = closed ? 'closed' : 'open';
      for (const failed of [false, true]) {
        state.requests = failed ? [{ id: 'failed-result', digest: 'b'.repeat(64), publication: { pr: 17, sha: 'a'.repeat(40), workCycle: 1, status: 'pending', error: 'Uncertain' } }] : [];
        currentBody = replaceBodyState(newText, state);
        const result = projectTaskStatus(config, 8);
        const brief = taskBrief(result, { project: 'project-24-7', config: 'examples/factory.yaml' });
        expect(brief.reported).toMatchObject({ reason: 'Blocked on dependency', next: 'Ask owner', trigger: 'Owner reply', requirementsHash: oldHash, requirementsCurrent: false });
        expect(result.progress).toBeNull();
        if (failed && !closed) expect(brief.next).toContain('failed-result');
        if (closed) expect(brief.state).toBe('closed');
      }
    }
    delete state.progress.requirementsHash;
    currentBody = replaceBodyState(newText, state);
    const unknown = projectTaskStatus(config, 8);
    expect(unknown.reported).toMatchObject({ requirementsHash: null, requirementsCurrent: null });
    expect(unknown.progress).toBeNull();
    state.progress.requirementsHash = state.requirements.hash;
    nativeState = 'open'; state.requests = [];
    currentBody = replaceBodyState(newText, state);
    const fresh = projectTaskStatus(config, 8);
    expect(fresh.reported).toMatchObject({ requirementsHash: state.requirements.hash, requirementsCurrent: true });
    expect(fresh.progress?.revision).toBe('a'.repeat(40));
    state.progress = null;
    currentBody = replaceBodyState(newText, state);
    expect(projectTaskStatus(config, 8).reported).toBeNull();
  });
  it('preserves a reported blocker through the closed-issue projection and brief', () => {
    nativeState = 'closed';
    records.push(comment(3, { ...progress(), reason: 'Blocked: waiting for security review', next: 'Request security review', trigger: 'Security review reply' }));
    const projected = projectTaskStatus(settings(), 8);
    const brief = taskBrief(projected, { project: 'project-24-7', config: 'examples/factory.yaml' });
    expect(brief).toMatchObject({ state: 'closed', phase: 'Closed — native GitHub issue' });
    expect(brief.reason).toContain('Blocked: waiting for security review');
    expect(brief.next).toContain('Request security review');
    expect(brief.trigger).toContain('Security review reply');
  });
  it('accepts the actual shipped issue template as a canonical task description', () => {
    const template = readFileSync('.github/ISSUE_TEMPLATE/task.md', 'utf8');
    expect(template.match(/^\| (?:Parent|Depends on|Blocks) \| — \|$/gm)).toEqual([
      '| Parent | — |', '| Depends on | — |', '| Blocks | — |',
    ]);
    expect(template.match(/^## .+$/gm)).toEqual(['## Problem / goal', '## In scope', '## Out of scope', '## Acceptance criteria']);
    expect(template).toContain('- [ ] **AC-01**');
    const snapshot = issueRequirements(template);
    expect(snapshot).toContain('## Acceptance criteria');
    const state = githubFixtures.canonicalState();
    state.requirements = { algorithm: 'sha256', hash: digest(snapshot), snapshot };
    expect(issueRequirements(replaceBodyState(template, state))).toBe(snapshot);
    expect(digest(issueRequirements(replaceBodyState(template, state)))).toBe(state.requirements.hash);
    expect(() => issueRequirements('## Problem and bounded result\n\n## Acceptance\nOnly criteria')).toThrow('outcome requirements');
  });
  it('keeps a managed assignment without a binding unknown and renders an empty decision scope', () => {
    const state = githubFixtures.canonicalState();
    state.binding = null;
    currentBody = replaceBodyState(githubFixtures.canonicalText, state);
    const config = settings();
    config.taskDefaults!.outcomes = [];

    const result = projectTaskStatus(config, 8);
    expect(result).toMatchObject({ source: 'managed-body', owner: 'worker', thread: '❔ unknown — no binding receipt', requirementsCurrent: true });
    expect(result.decisions).toEqual([]);
    expect(taskStatusMarkdown(result)).toContain('**Decisions:** ❔ unknown');
  });
  it('distinguishes assignment from execution and does not treat a ready label or header as proof', () => {
    expect(status()).toMatchObject({ phase: '⏳ pending — assigned; execution unverified', owner: 'github-pilot-worker', cycle: 1,
      requirements: 'Matched — current MAIN snapshot', sourceTimestamp: now, progress: null });
    records = [];
    expect(status()).toMatchObject({ owner: 'Unassigned', phase: '❔ unknown — execution unverified', sourceTimestamp: null });
    const result = projectTaskStatus(settings(), 8);
    const markdown = taskStatusMarkdown(result);
    expect(markdown).toContain('unknown — no canonical progress');
    expect(taskStatusMarkdown(projectTaskStatus(settings(), 11))).not.toContain('| #12');
    records = [comment(2, { ...assignment, issue: root+'/wrong' })];
    expect(status).toThrow('different canonical issue');
    records = [comment(1, assignment), comment(2, { ...assignment, requestId: 'second-owner' })];
    expect(status).toThrow('Multiple assignments');
  });

  it('detects MAIN edits, preserves reconciliation history and ignores projected header changes', () => {
    currentBody = 'header not authoritative\n'+body;
    expect(status().requirements).toContain('Matched');
    currentBody += 'New requirements\n';
    expect(status()).toMatchObject({ next: expect.stringContaining('make task-reconcile'), phase: '⛔ blocked — requirements changed', owner: 'github-pilot-worker', trigger: 'New matching owner/cycle requirements-reconcile record' });
    expect(status().reason).toContain(digest(issueRequirements(currentBody)));
    const snapshot = issueRequirements(currentBody);
    records.push(comment(3, { ...relation, kind: 'requirements-reconcile', requestId: 'explicit-reconciliation', requirements: { ...requirements, hash: digest(snapshot), snapshot } }));
    expect(status().requirements).toContain('Matched');
    expect(status().sourceRefs).toContain(`${root}#issuecomment-3`);
    currentBody = null;
    expect(status).toThrow('lacks canonical');
    expect(issueRequirements('no required heading')).toBe('no required heading');
  });

  it('hashes arbitrary issue text without managed metadata or execution views and rejects empty requirements', () => {
    const metadata = '<!-- project-24-7:metadata:start -->\nManaged metadata\n<!-- project-24-7:metadata:end -->';
    const execution = '<!-- project-24-7:execution:start -->\n## Outcome and problem\nGenerated view\n<!-- project-24-7:execution:end -->';
    for (const text of ['## Цель\r\nНазначить задачу.\r\n## Сделать\r\nПроверить результат.\r\n', 'Plain requirements without headings.']) {
      const unmanaged = text.trim();
      const source = metadata + '\n\n' + text + '\n\n' + execution;
      expect(issueRequirements(source)).toBe(unmanaged);
      expect(digest(issueRequirements(source))).toBe(digest(unmanaged));
      expect(issueRequirements(source.replace('Managed metadata', 'Updated metadata').replace('Generated view', 'Updated view'))).toBe(unmanaged);
    }
    for (const empty of ['', ' \r\n\t', metadata, execution, metadata + '\n\n' + execution]) {
      expect(() => issueRequirements(empty)).toThrow('unknown');
    }
  });

  it('reports owner-declared concrete wait/next/trigger and bounded child blockers without inventing child assignments', () => {
    records.push(comment(2, { ...relation, kind: 'binding-receipt', requestId: 'actual-binding', threadId: 'actual', link: 't3-thread://v2/environment/thread' }), comment(3, progress()));
    const result = projectTaskStatus(settings(), 8);
    expect(result).toMatchObject({ owner: 'github-pilot-worker', thread: 't3-thread://v2/environment/thread',
      sourceTimestamp: now, reason: expect.stringContaining('independent reviewer'), trigger: 'Candidate gate and independent review reply',
      progress: { revision: 'a'.repeat(40), timestamp: now } });
    const markdown = taskStatusMarkdown(result);
    for (const expected of ['**Wait:**', '**Next:**', '**Trigger:**', now, 'issuecomment-3']) expect(markdown).toContain(expected);
    expect(vi.mocked(execFileSync).mock.calls.every(call => !call[1]!.includes('PATCH'))).toBe(true);
    // Same SHA in a different cycle and foreign owner never supplies current progress.
    records.push(comment(4, { ...progress(), owner: 'someone-else' }), comment(5, { ...progress(), workCycle: 2 }));
    expect(status().sourceRefs.at(-1)).toBe(`${root}#issuecomment-3`);
    records = [comment(3, progress()), comment(10, assignment)];
    expect(status().phase).toContain('execution unverified');
  });

  it('hashes an actual heading outside projections, quotes and code fences while preserving MAIN bytes', () => {
    const start = '<!-- project-24-7:execution:start -->';
    const end = '<!-- project-24-7:execution:end -->';
    for (const header of [
      'Projected header quotes "## Outcome and problem" as prose.',
      `${start}\n## Outcome and problem\nGenerated text\n${end}`,
      '> ## Outcome and problem\nQuoted example',
      `\`\`\`md\n## Outcome and problem\n${start}\n\`\`\``,
      '~~~~md\n## Outcome and problem\nnot closed here\n~~~~',
      '````md\n```\n~~~~\n```` not a closing fence\n````',
    ]) expect(issueRequirements(header + '\n' + body)).toBe(body);
    const windows = body.replaceAll('\n', '\r\n');
    expect(issueRequirements('Header\r\n' + windows)).toBe(windows);
    const fencedMain = body + '\n```md\n## Outcome and problem\n```\n';
    expect(issueRequirements(fencedMain)).toBe(fencedMain);
    for (const broken of [start + '\n' + start, start + '\n' + end + '\n' + start, end, start + '\n' + body]) {
      expect(() => issueRequirements(broken)).toThrow('managed metadata markers');
    }
    expect(() => issueRequirements(body + body)).toThrow('Ambiguous');
    expect(issueRequirements('<!--\n## Outcome\n-->\nText\n')).toBe('<!--\n## Outcome\n-->\nText');
    const commented = body + '\n<!--\n## Outcome and problem\n-->\n';
    expect(issueRequirements(commented)).toBe(commented);
    expect(issueRequirements('<!--\n## Outcome\n-->\n' + body)).toBe(body);
    for (const fenced of ['```md\n<!--\n```', '~~~md <!--\n## Outcome\n~~~']) {
      expect(issueRequirements(fenced + '\n' + body)).toBe(body);
    }
    expect(issueRequirements('<!--\n```\n## Outcome\n-->\n' + body)).toBe(body);
    expect(issueRequirements('Unclosed ` <!--\n## Outcome\n-->\n' + body)).toBe(body);
    for (const prefix of ['Literal `<!--` marker.\n\n', 'Escaped \\<!-- marker.\n\n', 'Literal ``<!-- ` marker``.\n\n']) {
      expect(issueRequirements(prefix + body)).toBe(body);
    }
    const escapedComment = 'Escaped backslash \\\\<!--\n## Outcome\n-->\n';
    expect(issueRequirements(escapedComment)).toBe(escapedComment.trim());
  });

  it('accepts the concise outcome heading without changing its bytes or guessing missing content', () => {
    const concise = '## Outcome\r\n\r\nRemove the old workflow.\r\n\r\n## Acceptance\r\n\r\nVerify the result.\r\n';
    expect(issueRequirements('Header\r\n' + concise)).toBe(concise);
    expect(digest(issueRequirements(concise))).toBe(digest(concise));
    expect(() => issueRequirements('## Outcome\n\n## Acceptance\n\nOnly criteria.')).toThrow('outcome requirements');
    for (const empty of ['\n\n##\tAcceptance\nCriteria', '\n<!-- only a comment -->\n', '\n<!-- multi\nline -->\n## Acceptance\nCriteria', '\n<!-- unclosed comment']) {
      expect(() => issueRequirements('## Outcome' + empty)).toThrow('outcome requirements');
    }
    const withComment = '## Outcome\n<!-- context -->\nReal outcome.\n\n##\tAcceptance\nCriteria';
    expect(issueRequirements(withComment)).toBe(withComment);
    expect(digest(issueRequirements(withComment))).toBe(digest(withComment));
    const literal = '## Outcome\nDocument `<!--` and \\<!-- markers.\n';
    expect(issueRequirements(literal)).toBe(literal);
    expect(() => issueRequirements('## Outcome\nText\n\n' + body)).toThrow('Ambiguous');
    expect(issueRequirements('```\n## Outcome\nText\n```')).toBe('```\n## Outcome\nText\n```');
  });

  it('keeps narrative and repeated provenance out of the compact view while retaining full historical detail', () => {
    const report = progress(); report.reason = 'Old alarm disabled report. '.repeat(30); report.next = 'Next step. '.repeat(30);
    records.push(comment(3, report));
    const markdown = taskStatusMarkdown(projectTaskStatus(settings(), 8));
    const visible = markdown.split('<details>')[0];
    expect(visible).not.toContain(report.reason);
    expect(visible).toContain('not current native T3/alarm facts');
    expect(visible.split('Sources:')).toHaveLength(2);
    expect(visible).not.toContain('cycle: null');
    expect(markdown).toContain(JSON.stringify(report.reason));
    expect(markdown).toContain('<summary>Full details and timestamped historical owner reports</summary>');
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
    const args = ['--config', 'examples/factory.yaml', '--project', 'project-24-7', '--issue', '8', '--format', 'json', 'task-status'];
    const writer = vi.fn<(value: string) => void>();
    runCli(args, writer);
    expect(JSON.parse(writer.mock.calls[0][0])).not.toHaveProperty('children');
    runCli([...args, '--format', 'markdown'], writer);
    expect(writer.mock.calls[1][0]).toContain('next:');
    expect(() => runCli([...args, '--pr', '16'], writer)).toThrow('requires');
    expect(() => runCli(args.filter(v => v !== '--issue' && v !== '8'), writer)).toThrow('requires');
    const mixed = [...args.slice(0, -1), '--contract', 'removed', 'pr-status'];
    expect(() => runCli(mixed, writer)).toThrow('Unknown option');
    expect(writer).toHaveBeenCalledTimes(2);
  });
});


it('renders the reviewer regression: valid 3565-character managed result without a text-size failure', () => {
  const state = githubFixtures.canonicalState();
  const reason = 'Valid detailed result. '.repeat(155);
  expect(reason).toHaveLength(3565);
  state.progress = { sha: 'a'.repeat(40), requirementsHash: state.requirements.hash, at: now,
    reason, next: 'Independent review', trigger: 'Reviewer reply', evidence: [root], slices: [] };
  currentBody = replaceBodyState(githubFixtures.canonicalText, state);
  const args = ['--config', 'examples/factory.yaml', '--project', 'project-24-7', '--issue', '8', 'task-status'];
  const output: string[] = [];
  for (const format of [[], ['--format', 'brief'], ['--format', 'markdown'], ['--format', 'json']]) runCli([...args, ...format], value => output.push(value));
  for (const value of output.slice(0, 3)) {
    expect(value).toContain(`reason: ${reason.slice(0, 300)}… (full: FORMAT=json)`);
    expect(value.trim().split('\n').at(-1)).toBe('next: Reconcile the live PR and publish task-result for its current head');
  }
  expect(JSON.parse(output[3]).reason).toBe(reason.trim());
  expect(JSON.parse(output[3]).reported.requirementsCurrent).toBe(true);
  expect(execFileSync).not.toHaveBeenCalledWith(expect.anything(), expect.arrayContaining(['PATCH']), expect.anything());
});

it('leaves missing task dependency source unknown', () => {
  currentBody = null; records = [];
  expect(projectTaskStatus(settings(), 8).dependencies).toEqual({ complete: false, items: [] });
});

it('projects English and Russian dependency states in status JSON, text and markdown', () => {
  for (const label of ['Depends on', 'Зависит от']) {
    const f = githubFixtures.githubFixture();
    f.issues.get(8)!.body = header('#11, #12', label);
    f.issues.get(11)!.state = 'closed';
    const status = projectTaskStatus(settings(), 8);
    expect(status.dependencies.items.map(item => item.state)).toEqual(['closed', 'open']);
    expect(status.advisory.admission.state).toBe('no');
    expect(taskOutput.renderTask(status, { project: 'project-24-7', config: 'examples/factory.yaml' })).toContain('depends: #11 ✅ closed · #12 ❌ open');
    expect(taskStatusMarkdown(status)).toContain('#11 ✅ closed');
    f.issues.get(12)!.state = 'closed';
    expect(projectTaskStatus(settings(), 8).advisory.admission).toMatchObject({ state: 'yes', reason: 'header_dependencies_closed' });
    f.issues.get(8)!.body = header('—');
    expect(taskOutput.renderTask(projectTaskStatus(settings(), 8), { project: 'project-24-7', config: 'x' })).toContain('depends: —');
    expect(taskStatusMarkdown(projectTaskStatus(settings(), 8))).toContain('**Depends:** —');
  }
});


it('projects command starts and completion in task-status JSON, text and markdown', () => {
  const f = githubFixtures.githubFixture();
  const state = githubFixtures.canonicalState();
  const receipt = commandReceipt({ role: 'implementer', sessionId: state.assignment!.sessionId },
    { verb: 'task-result', issue: 8, pr: 17, head: 'a'.repeat(40), alias: 'implementer-8', recovery: 'Repeat original task-result' }, { requestId: 'original' }, '2026-11-11T14:12:00.000Z');
  state.requests.push(receipt, { id: 'legacy', digest: 'a'.repeat(64), publication: null });
  f.setState(state);
  const project = f.config.projects['project-24-7'].githubReadiness!;
  const running = projectTaskStatus(project, 8);
  expect(running.commands).toEqual([expect.objectContaining({ requestId: receipt.id, summary: 'in flight: implementer-8 task-result since 14:12', finishedAt: null, exit: null })]);
  expect(taskOutput.renderTask(running, { project: 'project-24-7', config: 'examples/factory.yaml' })).toContain('in flight: implementer-8 task-result since 14:12');
  expect(taskStatusMarkdown(running)).toContain('in flight: implementer-8 task-result since 14:12');
  finishCommand(receipt, '2026-11-11T14:13:02.000Z', 2);
  f.setState(state);
  const finished = projectTaskStatus(project, 8);
  expect(finished.commands[0]).toMatchObject({ startedAt: receipt.command!.startedAt, finishedAt: '2026-11-11T14:13:02.000Z', exit: 2 });
  expect(taskOutput.renderTask(finished, { project: 'project-24-7', config: 'examples/factory.yaml' })).toContain('finished: implementer-8 task-result since 14:12; end 2026-11-11T14:13:02.000Z; exit 2');
  expect(taskStatusMarkdown(finished)).not.toContain('in flight:');
});
