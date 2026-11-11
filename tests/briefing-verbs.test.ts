import { expect, it } from 'vitest';
import { startupContext } from '../src/bootstrap.js';
import { renderBriefing } from '../src/output/briefing.js';
import { configuration, nativeCiEvidence } from './fixture.js';
import { ciNext } from '../src/ci.js';
import { ciActionableBrief } from '../src/ci-brief.js';
import { renderCi } from '../src/output/ci-status.js';

it('advertises read commands and only permitted role verbs in both briefing formats', () => {
  const config = configuration();
  const reads = ['briefing', 'task-status', 'pr-status', 'ci-status'];
  const roles = {
    coordinator: [...reads, 'capacity', 'task-assign', 'task-release', 'deliver', 'task-new', 'task-ready', 'task-edit'],
    implementer: [...reads, 'task-start', 'task-result'],
    reviewer: [...reads, 'review'],
    acceptor: reads,
    observer: [...reads, 'capacity'],
  };
  for (const [role, names] of Object.entries(roles)) {
    const source = startupContext(config, role, 'sample');
    const context = JSON.parse(source);
    expect(context.commands.map((entry: { command: string }) => entry.command)).toEqual(names.map(name => `make ${name}`));
    for (const output of [source, renderBriefing(source)]) {
      for (const legacy of ['task-update', 'task-decision', 'command-help', 'pr-check', 'pr-status-update', 'task-deliver', 'ci-check', 'verify']) {
        expect(output).not.toMatch(new RegExp(`make ${legacy}\\b`));
      }
      expect(output).toContain('exact-SHA CI run is queued');
      expect(output).toContain('report the local result for that SHA');
    }
  }
});

it('shows queued duration at observation time without changing CI facts or other states', () => {
  const evidence = nativeCiEvidence();
  for (const [status, runStatus, age, expected] of [
    ['pending', 'queued', 125900, 'queued 125s'],
    ['pending', 'queued', -1000, 'queued 0s'],
    ['pending', 'in_progress', 125900, null],
    ['success', 'completed', 125900, null],
    ['no-run', null, 125900, null],
    ['pending', null, 125900, null],
  ] as const) {
    const snapshot = { ...evidence, status,
      observed_at: new Date(Date.parse(evidence.run.created_at) + age).toISOString(),
      run: runStatus ? { ...evidence.run, status: runStatus } : null };
    const original = JSON.stringify(snapshot);
    const next = ciNext(snapshot, 'feature');
    const output = renderCi({ ...snapshot, next, brief: ciActionableBrief(snapshot, next) });
    if (expected) expect(output).toContain(`queue: ${expected}\n`);
    else expect(output).not.toContain('queue:');
    expect(output.trim().split('\n').at(-1)).toMatch(/^next:/);
    expect(JSON.stringify(snapshot)).toBe(original);
  }
});
