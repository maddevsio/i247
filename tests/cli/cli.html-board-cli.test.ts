import { boardState, issue, owned, pull } from '../fixtures/board-fixture.js';
import { fixtureConfigFile } from '../fixtures/fixture.js';
import { htmlOutput } from '../../src/bootstrap/render-html-output.js';
import { runCli } from '../../src/cli/cli.js';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { expect, it } from 'vitest';

it('renders the same board snapshot with one path on stdout and no additional data path', async () => {
  const { readTrackedConfig } = await import('../../src/config/tracked-config.js');
  const file = fixtureConfigFile();
  const config = JSON.parse(readFileSync(file.path, 'utf8'));
  const project = readTrackedConfig('i247.yaml').projects.i247;
  config.projects.example.workflow = project.workflow;
  config.projects.example.githubReadiness.decisions = project.githubReadiness!.decisions;
  writeFileSync(file.path, JSON.stringify(config));
  const started = owned(8);
  started.execution = { assignmentId: started.assignment!.id, workCycle: 1, startedAt: '2026-01-01T00:00:00Z', progressedAt: null, progress: null,
    input: null, output: null, resources: null, checkpointDue: null, wait: null, next: 'Implement candidate' };
  boardState.issues.push(issue(8, started)); boardState.pulls.push(pull(8));
  const writes: string[] = [];
  const args = ['board', '--config', file.path, '--project', 'example'];
  try {
    await runCli([...args, '--format', 'json'], text => writes.push(text));
    const before = boardState.calls.length;
    await runCli([...args, '--format', 'html'], text => writes.push(text));
    expect(boardState.calls.length).toBe(before * 2);
    expect(writes[1]).toMatch(/^\/[^\n]+\.html\n$/);
    const source = readFileSync(writes[1].trim(), 'utf8');
    const board = JSON.parse(writes[0]);
    expect(source).toContain(`#${board.tasks[0].issue}`);
    expect(source).toContain(board.tasks[0].pr.head.slice(0, 7));
    for (const options of [{ config: file.path }, { project: 'missing' }]) {
      const path = htmlOutput('board', board, options).trim();
      try { expect(readFileSync(path, 'utf8')).toContain('<h1>Board</h1>'); }
      finally { rmSync(dirname(path), { recursive: true }); }
    }
  } finally {
    file.remove(); if (writes[1]) rmSync(dirname(writes[1].trim()), { recursive: true });
  }
});
