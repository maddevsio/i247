import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import { assignment, body, comment, digest, now, observations, progress, root, setFacts, settings, status } from '../fixtures/task-status-fixture.js';
import { execFileSync } from 'node:child_process';
import { expect, it, vi } from 'vitest';
import { issueRequirements } from '../../src/task/task-observation.js';
import { requirements } from '../../src/publication/github-requirements.js';
import { canonicalState } from '../fixtures/github-fixture.js';
import * as projection from '../../src/task/task-status.js';

function ownedTask() {
  const state = canonicalState();
  state.assignment!.owner = 'github-pilot-worker';
  state.requirements = requirements(body);
  state.updatedAt = now;
  return state;
}

it('distinguishes verified installation ownership from issue labels and historical assignment comments', () => {
  expect(status()).toMatchObject({ owner: 'Unassigned', phase: '❔ unknown — execution unverified', sourceTimestamp: null });
  observations.records = [comment(2, { ...assignment, issue: root + '/wrong' }), comment(3, { ...assignment, requestId: 'second-owner' })];
  expect(status().owner).toBe('Unassigned');
  setFacts(ownedTask(), body);
  expect(status()).toMatchObject({ source: 'installation', phase: '⏳ pending — assigned; execution unverified', owner: 'github-pilot-worker', cycle: 1,
    requirements: 'Matched — current requirements digest', sourceTimestamp: now, progress: null });
});

it('detects requirements edits through live issue prose and reads the accepted digest from the installation', () => {
  const state = ownedTask();
  setFacts(state, 'header not authoritative\n' + body);
  expect(status().requirements).toContain('Matched');
  const changed = 'header not authoritative\n' + body + 'New requirements\n';
  observations.currentBody = changed;
  expect(status()).toMatchObject({ next: asymmetric.stringContaining('i247 task-reconcile'), phase: '⛔ blocked — requirements changed', owner: 'github-pilot-worker' });
  expect(status().reason).toContain(digest(issueRequirements(changed)));
  state.requirements = requirements(changed);
  setFacts(state, changed);
  expect(status().requirements).toContain('Matched');
  expect(status().sourceRefs).toContain(root);
  observations.currentBody = null;
  expect(status().reason).toBe('Issue lacks configured task sections.');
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


it('projects owner-declared wait, next and trigger from installed facts', () => {
  const state = ownedTask();
  state.binding = { threadId: 'actual', link: 't3-thread://v2/environment/thread', reference: root };
  const { revision, reason, next, trigger, evidence, slices } = progress();
  state.progress = { sha: revision, at: now, requirementsHash: state.requirements.hash, reason, next, trigger, evidence,
    slices: slices.map(item => ({ ...item, phase: item.issue === 11 ? 'reported-complete' : 'implementing' })) };
  setFacts(state, body);
  const result = projection.projectTaskStatus(settings(), 8);
  expect(result).toMatchObject({ owner: 'github-pilot-worker', thread: 't3-thread://v2/environment/thread',
    sourceTimestamp: now, reason: asymmetric.stringContaining('independent reviewer'), trigger: 'Candidate gate and independent review reply',
    progress: { revision, timestamp: now } });
  expect(vi.mocked(execFileSync).mock.calls.every(call => !call[1]!.includes('PATCH'))).toBe(true);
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
