import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { runCli } from '../src/cli.js';
import type { Assignment, AuditEvent, Task } from '../src/domain/types.js';
import { Store } from '../src/storage.js';

it('reworks acceptance through CLI commands while preserving history and requiring fresh revision evidence', () => {
  const directory = mkdtempSync(join(tmpdir(), 'acceptance-rework-'));
  const db = join(directory, 'commands.sqlite');
  const command = (role: string, tool: string, input: object) => {
    let output = '';
    runCli(['--config', 'examples/factory.yaml', '--db', db, '--role', role, '--session', `fixture-${role}`,
      'call', tool, JSON.stringify(input)], text => { output = text; });
    return JSON.parse(output);
  };
  try {
    let task: Task = command('coordinator', 'task.create', {
      requestId: 'acceptance-rework', projectId: 'sample', processId: 'feature', title: 'Fixture acceptance correction',
    });
    const taskId = task.id;
    const advance = (transition: string) => command('coordinator', 'task.advance', { taskId, expectedVersion: task.version, transition });
    command('implementer', 'assignment.claim', { taskId });
    command('implementer', 'work.submit', { taskId, revision: 'old-revision', summary: 'Fixture implementation' });
    task = command('implementer', 'check.record', { taskId, revision: 'old-revision', passed: true, command: 'Fixture gate declaration; no external check executed' });
    task = advance('submit');
    command('reviewer', 'assignment.claim', { taskId });
    task = command('reviewer', 'review.record', { taskId, revision: 'old-revision', approved: true, summary: 'Fixture review' });
    task = advance('approve');
    const assignment: Assignment = command('acceptor', 'assignment.claim', { taskId });
    task = command('acceptor', 'acceptance.record', { taskId, revision: 'old-revision', accepted: false, summary: 'Fixture correction required' });
    const prior = task;
    const history: AuditEvent[] = command('coordinator', 'production.overview', {}).audit;
    task = advance('rework');
    expect(task).toMatchObject({ stage: 'implementation', assignmentId: null,
      version: prior.version + 1, activation: prior.activation + 1, evidence: prior.evidence });
    const preserved = new Store(db);
    try {
      expect(preserved.get<Assignment>('assignment', assignment.id)?.status).toBe('ended');
    } finally {
      preserved.close();
    }
    const overview = command('coordinator', 'production.overview', {});
    expect(overview.audit.slice(0, history.length)).toEqual(history);
    expect(overview.audit.at(-1)).toMatchObject({ action: 'transition:rework', version: task.version });
    expect(overview.tasks[0]).toEqual(task);
    command('implementer', 'assignment.claim', { taskId });
    expect(() => command('acceptor', 'acceptance.record', { taskId, revision: 'old-revision', accepted: true, summary: 'Late fixture' })).toThrow('ownership');
    task = command('implementer', 'work.submit', { taskId, revision: 'new-revision', summary: 'Fixture corrected implementation' });
    expect(task.evidence.at(-1)).toMatchObject({ kind: 'work', revision: 'new-revision', workCycle: 2 });
    expect(() => advance('submit')).toThrow('Missing passing check');
    expect(() => command('implementer', 'check.record', { taskId, revision: 'old-revision', passed: true, command: 'Stale fixture declaration' })).toThrow('stale');
    task = command('implementer', 'check.record', { taskId, revision: 'new-revision', passed: true, command: 'New fixture declaration' });
    task = advance('submit');
    command('reviewer', 'assignment.claim', { taskId });
    task = command('coordinator', 'production.overview', {}).tasks[0];
    expect(() => advance('approve')).toThrow('Missing passing review');
    expect(() => command('reviewer', 'review.record', { taskId, revision: 'old-revision', approved: true, summary: 'Stale fixture review' })).toThrow('stale');
    task = command('reviewer', 'review.record', { taskId, revision: 'new-revision', approved: true, summary: 'Fresh fixture review' });
    task = advance('approve');
    expect(task.stage).toBe('acceptance');
    expect(task.evidence.filter(item => item.workCycle === task.workCycle).every(item => item.revision === 'new-revision')).toBe(true);
  } finally {
    rmSync(directory, { recursive: true });
  }
});
