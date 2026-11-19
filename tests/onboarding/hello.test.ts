import { expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { commandCatalog } from '../../src/cli/command-catalog.js';
import { runCli } from '../../src/cli/cli.js';
import { startupFixture } from '../fixtures/onboarding/startup.js';

it('guides setup for missing, invalid and valid configurations without writes', async () => {
  const fixture = startupFixture();
  try {
    expect(() => runCli(['start'], () => {})).toThrow('Unknown command');
    expect(commandCatalog.map(command => command.name)).toContain('task-start');
    const cwd = process.cwd();
    try {
      process.chdir(fixture.root);
      let discovered = '';
      await runCli(['hello'], text => { discovered += text; });
      expect(discovered).toContain('next: i247 diagnostics');
      const empty = join(fixture.root, 'empty'); mkdirSync(empty); process.chdir(empty);
      let missing = '';
      await runCli(['hello'], text => { missing += text; });
      expect(missing).toContain('next: i247 init');
    } finally { process.chdir(cwd); }
    let selected = '';
    await runCli(['hello', '--config', join(fixture.root, 'absent'), '--project', 'requested', '--format', 'json'], text => { selected += text; });
    expect(JSON.parse(selected).next).toBe("i247 init --project 'requested'");
    selected = '';
    await runCli(['hello', '--config', fixture.path, '--project', 'requested', '--format', 'json'], text => { selected += text; });
    expect(JSON.parse(selected)).toMatchObject({ checked: expect.stringContaining('does not match configured project target'), next: expect.stringContaining("--project 'target'") });
    selected = '';
    await runCli(['hello', '--config', fixture.path, '--project', 'target', '--format', 'json'], text => { selected += text; });
    expect(JSON.parse(selected).next).toContain("--project 'target'");
    let textOutput = '';
    await runCli(['hello', '--config', fixture.path], text => { textOutput += text; });
    expect(textOutput).toContain('next: i247 diagnostics');
    const invalid = join(fixture.root, 'invalid.yaml');
    writeFileSync(invalid, 'invalid: true');
    for (const [path, next] of [[join(fixture.root, 'missing.yaml'), 'i247 init'], [invalid, 'i247 config check'], [fixture.path, 'i247 diagnostics']]) {
      let result = '';
      await runCli(['hello', '--config', path, '--format', 'json'], text => { result += text; });
      const plan = JSON.parse(result);
      expect(plan.next).toContain(next);
      expect(plan.steps.join(' ')).toMatch(/build and test.*CI.*profiles.*OWNER.*bootstrap PR/s);
      expect(plan.steps.join(' ')).toContain('contextSourcePath');
    }
  } finally { fixture.remove(); }
});
