import { z } from 'zod';
import { expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { commandCatalog } from '../../src/cli/command-catalog.js';
import { runCli } from '../../src/cli/cli.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { startupFixture } from '../fixtures/onboarding/startup.js';

const helloPlan = z.object({ next: z.string(), steps: z.array(z.string()) });

it('guides setup for missing, invalid and valid configurations without writes', async () => {
  const fixture = startupFixture();
  try {
    await expect(runCli(['start', '--config', fixture.path], () => {})).rejects.toThrow('Configure t3.management');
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
      expect(missing).toContain(`next: i247 diagnostics --config '${fixture.path}'`);
    } finally { process.chdir(cwd); }
    let selected = '';
    await runCli(['hello', '--config', join(fixture.root, 'absent'), '--format', 'json'], text => { selected += text; });
    expect(JSON.parse(selected) as unknown).toHaveProperty('next', "i247 init");
    selected = '';
    await runCli(['hello', '--config', fixture.path, '--format', 'json'], text => { selected += text; });
    expect(JSON.parse(selected) as unknown).toHaveProperty('next', `i247 diagnostics --config '${fixture.path}'`);
    let textOutput = '';
    await runCli(['hello', '--config', fixture.path], text => { textOutput += text; });
    expect(textOutput).toContain('next: i247 diagnostics');
    const invalid = join(fixture.root, 'invalid.yaml');
    writeFileSync(invalid, 'invalid: true');
    for (const [path, next] of [[join(fixture.root, 'missing.yaml'), 'i247 init'], [invalid, 'i247 config check'], [fixture.path, 'i247 diagnostics']]) {
      let result = '';
      await runCli(['hello', '--config', path, '--format', 'json'], text => { result += text; });
      const plan = helloPlan.parse(JSON.parse(result));
      expect(plan.next).toContain(next);
      expect(plan.steps.join(' ')).toMatch(/build and test.*CI.*profiles.*OWNER.*bootstrap PR/s);
      expect(plan.steps.join(' ')).toContain('contextSourcePath');
      expect(plan.steps.join(' ')).toMatch(/AGENTS\.md.*CLAUDE\.md.*conflicts.*guarded merges/);
    }
  } finally { fixture.remove(); }
});


it('offers init when the current directory and its parents have no config', async () => {
  const directory = temporaryDirectory('hello-unconfigured-');
  const cwd = process.cwd();
  try {
    process.chdir(directory.path);
    let output = '';
    await runCli(['hello', '--format', 'json'], text => { output += text; });
    expect(JSON.parse(output) as unknown).toHaveProperty('next', 'i247 init');
  } finally { process.chdir(cwd); directory.remove(); }
});
