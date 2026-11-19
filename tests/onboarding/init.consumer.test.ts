import { expect, it, vi } from 'vitest';
import { writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { cliInput } from '../../src/cli/cli-input.js';
import { runCli } from '../../src/cli/cli.js';
import { probe } from '../../src/onboarding/process.js';
vi.mock('../../src/onboarding/process.js', () => ({ probe: vi.fn() }));
vi.mock('../../src/github/github-process.js', () => ({ githubExec: vi.fn(() => { throw new Error('Unexpected GitHub access'); }) }));

it('initializes an unrelated checkout with its own README and gets a local first briefing action', async () => {
  const directory = temporaryDirectory('consumer-init-');
  const cwd = process.cwd();
  vi.mocked(probe).mockImplementation((_command, args) => args[0] === 'repo'
    ? JSON.stringify({ nameWithOwner: 'outside/notetaker', defaultBranchRef: { name: 'trunk' }, primaryLanguage: null })
    : args.includes('user') ? 'publisher' : JSON.stringify({ workflows: [] }));
  try {
    writeFileSync(join(directory.path, 'README.md'), '# My unrelated product\n');
    process.chdir(directory.path);
    const output: string[] = [];
    await runCli(['init', '--defaults'], text => output.push(text));
    expect(readFileSync('README.md', 'utf8')).toBe('# My unrelated product\n');
    await runCli(['config', 'check', '--default-config', '/unused/launcher-fallback.yaml'], text => output.push(text));
    expect(output.join('')).toContain('Config valid:');
    for (const role of ['supervisor', 'coordinator', 'implementer']) {
      let briefing = '';
      await runCli(['briefing', '--default-config', '/unused/launcher-fallback.yaml', '--project', 'notetaker', '--role', role], text => { briefing += text; });
      expect(briefing).toContain(`briefing: ${role} · notetaker`);
      expect(briefing).toMatch(/next: i247 |next: 'i247'/);
      expect(briefing).not.toContain('docs/worker-protocol.md');
    }
    let action = '';
    await runCli(['briefing', '--default-config', '/unused/launcher-fallback.yaml', '--role', 'supervisor', '--section', 'nextCommand'], text => { action += text; });
    expect(JSON.parse(action)).toBe("'i247' --project 'notetaker' diagnostics");
    expect(cliInput(['--project', 'notetaker', 'diagnostics'], () => {}, true).command).toBe('diagnostics');
    console.info('consumer proof: own README preserved; init writes one root config; offline check valid; three role briefings return first action');
  } finally { process.chdir(cwd); directory.remove(); }
});
