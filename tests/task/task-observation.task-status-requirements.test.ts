import { assignment, body, comment, digest, now, observations, progress, relation, requirements, root, settings, status } from '../fixtures/task-status-fixture.js';
import { execFileSync } from 'node:child_process';
import { expect, it, vi } from 'vitest';
import { issueRequirements } from '../../src/task/task-observation.js';
import * as projection from '../../src/task/task-status.js';

  it('distinguishes assignment from execution and does not treat a ready label or header as proof', () => {
    expect(status()).toMatchObject({ phase: '⏳ pending — assigned; execution unverified', owner: 'github-pilot-worker', cycle: 1,
      requirements: 'Matched — current MAIN snapshot', sourceTimestamp: now, progress: null });
    observations.records = [];
    expect(status()).toMatchObject({ owner: 'Unassigned', phase: '❔ unknown — execution unverified', sourceTimestamp: null });
    const result = projection.projectTaskStatus(settings(), 8);
    const markdown = projection.taskStatusMarkdown(result);
    expect(markdown).toContain('unknown — no canonical progress');
    expect(projection.taskStatusMarkdown(projection.projectTaskStatus(settings(), 11))).not.toContain('| #12');
    observations.records = [comment(2, { ...assignment, issue: root+'/wrong' })];
    expect(status).toThrow('different canonical issue');
    observations.records = [comment(1, assignment), comment(2, { ...assignment, requestId: 'second-owner' })];
    expect(status).toThrow('Multiple assignments');
  });


  it('detects MAIN edits, preserves reconciliation history and ignores projected header changes', () => {
    observations.currentBody = 'header not authoritative\n'+body;
    expect(status().requirements).toContain('Matched');
    observations.currentBody += 'New requirements\n';
    expect(status()).toMatchObject({ next: expect.stringContaining('i247 task-reconcile'), phase: '⛔ blocked — requirements changed', owner: 'github-pilot-worker', trigger: 'New matching owner/cycle requirements-reconcile record' });
    expect(status().reason).toContain(digest(issueRequirements(observations.currentBody)));
    const snapshot = issueRequirements(observations.currentBody);
    observations.records.push(comment(3, { ...relation, kind: 'requirements-reconcile', requestId: 'explicit-reconciliation', requirements: { ...requirements, hash: digest(snapshot), snapshot } }));
    expect(status().requirements).toContain('Matched');
    expect(status().sourceRefs).toContain(`${root}#issuecomment-3`);
    observations.currentBody = null;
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
    observations.records.push(comment(2, { ...relation, kind: 'binding-receipt', requestId: 'actual-binding', threadId: 'actual', link: 't3-thread://v2/environment/thread' }), comment(3, progress()));
    const result = projection.projectTaskStatus(settings(), 8);
    expect(result).toMatchObject({ owner: 'github-pilot-worker', thread: 't3-thread://v2/environment/thread',
      sourceTimestamp: now, reason: expect.stringContaining('independent reviewer'), trigger: 'Candidate gate and independent review reply',
      progress: { revision: 'a'.repeat(40), timestamp: now } });
    const markdown = projection.taskStatusMarkdown(result);
    for (const expected of ['**Wait:**', '**Next:**', '**Trigger:**', now, 'issuecomment-3']) expect(markdown).toContain(expected);
    expect(vi.mocked(execFileSync).mock.calls.every(call => !call[1]!.includes('PATCH'))).toBe(true);
    // Same SHA in a different cycle and foreign owner never supplies current progress.
    observations.records.push(comment(4, { ...progress(), owner: 'someone-else' }), comment(5, { ...progress(), workCycle: 2 }));
    expect(status().sourceRefs.at(-1)).toBe(`${root}#issuecomment-3`);
    observations.records = [comment(3, progress()), comment(10, assignment)];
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
    observations.records.push(comment(3, report));
    const markdown = projection.taskStatusMarkdown(projection.projectTaskStatus(settings(), 8));
    const visible = markdown.split('<details>')[0];
    expect(visible).not.toContain(report.reason);
    expect(visible).toContain('not current native T3/alarm facts');
    expect(visible.split('Sources:')).toHaveLength(2);
    expect(visible).not.toContain('cycle: null');
    expect(markdown).toContain(JSON.stringify(report.reason));
    expect(markdown).toContain('<summary>Full details and timestamped historical owner reports</summary>');
  });
