import { z } from 'zod';
import { expect, it } from 'vitest';
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { commandCatalog } from '../../src/cli/command-catalog.js';
import { runCli } from '../../src/cli/cli.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { startupFixture } from '../fixtures/onboarding/startup.js';

const helloPlan = z.object({ next: z.string(), steps: z.array(z.string()) });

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
      const guidance = plan.steps.join('\n');
      expect(guidance).toContain('contextSourcePath');
      expect(guidance).toMatch(/default branch.*AGENTS\.md.*CLAUDE\.md.*build and test.*rulesets.*guarded merges/);
      expect(guidance).toMatch(/task labels.*native task fields\/types.*available provider profiles.*Reuse verified settings/);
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
    const plan = helloPlan.parse(JSON.parse(output));
    expect(plan.next).toBe('i247 init');
    const guidance = plan.steps.join('\n');
    expect(guidance).toMatch(/required aggregate.*fails on a required failure.*workflow dispatch inputs.*exact-candidate identity.*i247 init as a draft/s);
    expect(guidance).toMatch(/reproduce the refusal.*smallest reversible fix.*missing evidence or permission.*confirmed policy or workflow incompatibility/s);
    expect(guidance).toMatch(/actual refusal or missing contract.*what still works.*smallest supported remedy.*only for a material choice or policy conflict/);
    expect(guidance).toMatch(/works without changes.*skip the PR.*show the OWNER the diff.*only after the OWNER confirms/);
    expect(readdirSync(directory.path)).toEqual([]);
  } finally { process.chdir(cwd); directory.remove(); }
});
