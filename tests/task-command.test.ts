import { execFileSync } from 'node:child_process';
import { expect, it, vi } from 'vitest';
import { runCli } from '../src/cli.js';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));

it('renders compact read-only task Markdown through the CLI using controlled GitHub observations', () => {
  vi.mocked(execFileSync).mockImplementation((_command, args) => {
    expect(args).not.toContain('PATCH');
    const endpoint = String(args![1]);
    const number = Number(endpoint.match(/issues\/(\d+)/)![1]);
    return JSON.stringify(endpoint.includes('/comments') ? [] : {
      number, title: 'Unassigned slice', body: 'No assignment', state: 'open',
      html_url: `https://github.com/maddevsio/project-24-7/issues/${number}`,
      updated_at: '2026-11-10T20:00:00Z', labels: [{ name: 'ready' }],
    });
  });
  const output: string[] = [];
  runCli(['--config', 'examples/factory.yaml', '--project', 'sample', '--issue', '8', '--format', 'markdown', 'task-status'], value => output.push(value));
  expect(output).toHaveLength(1);
  expect(output[0].startsWith('# Issue #8 — ❔ unknown')).toBe(true);
  expect(output[0]).toContain('**Owner:** Unassigned');
  expect(execFileSync).toHaveBeenCalled();
});

it('exposes bounded brief JSON through the public task command and retains full JSON', () => {
  const output: string[] = [];
  const args = ['--config', 'examples/factory.yaml', '--project', 'sample', '--issue', '8'];
  runCli([...args, '--format', 'brief', 'task-status'], value => output.push(value));
  expect(Buffer.byteLength(output[0], 'utf8')).toBeLessThanOrEqual(6144);
  expect(JSON.parse(output[0])).toMatchObject({ issue: 8, advisory: { admission: { state: 'unknown' } }, nextCommand: null,
    fullCommand: "make task-status ISSUE=8 FORMAT=json PROJECT='sample' CONFIG='examples/factory.yaml'" });
  runCli([...args, '--format', 'json', 'task-status'], value => output.push(value));
  expect(JSON.parse(output[1])).toHaveProperty('assignmentHistory');
});
