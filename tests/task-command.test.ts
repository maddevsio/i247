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
