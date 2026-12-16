import { z } from 'zod';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { commandCatalog } from '../../src/cli/command-catalog.js';
import { runCli } from '../../src/cli/cli.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import * as processes from '../../src/onboarding/process.js';
import { startupFixture } from '../fixtures/onboarding/startup.js';

beforeEach(() => {
  vi.stubEnv('T3CODE_THREAD_ID', '');
  vi.stubEnv('ORCA_AGENT_SESSION_ID', '');
  vi.stubEnv('ORCA_TERMINAL_HANDLE', '');
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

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
    expect(JSON.parse(selected) as unknown).toHaveProperty('next', "i247 init --draft");
    selected = '';
    await runCli(['hello', '--config', fixture.path, '--format', 'json'], text => { selected += text; });
    expect(JSON.parse(selected) as unknown).toHaveProperty('next', `i247 diagnostics --config '${fixture.path}'`);
    let textOutput = '';
    await runCli(['hello', '--config', fixture.path], text => { textOutput += text; });
    expect(textOutput).toContain('next: i247 diagnostics');
    const invalid = join(fixture.root, 'invalid.yaml');
    writeFileSync(invalid, 'invalid: true');
    for (const [path, next] of [[join(fixture.root, 'missing.yaml'), 'i247 init --draft'], [invalid, 'i247 config check'], [fixture.path, 'i247 diagnostics']]) {
      let result = '';
      await runCli(['hello', '--config', path, '--format', 'json'], text => { result += text; });
      const plan = helloPlan.parse(JSON.parse(result));
      expect(plan.next).toContain(next);
      expect(plan.steps.join(' ')).toMatch(/default branch.*build and test.*aggregate check.*exact-candidate dispatch.*requiredJobs.*profiles/s);
      expect(plan.steps.join(' ')).toMatch(/proposed diff.*Ask once.*Only after confirmation.*create the approved branches.*passes verification as-is.*skip the PR.*After applying.*--bindings/s);
      expect(plan.steps.join(' ')).toContain('selected ADE’s observation capability');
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
    expect(JSON.parse(output) as unknown).toHaveProperty('next', 'i247 init --draft');
    const { steps } = helloPlan.parse(JSON.parse(output));
    expect(steps.join(' ')).toMatch(/init --draft.*profile catalog.*confirmed alternative.*unknown quota.*no commits.*suggestedBase SHA/s);
    expect(steps.find(step => step.includes("local i247 state report"))).toMatch(/nested files.*root-anchored patterns.*rerun hello/);
    expect(steps.find(step => step.includes('material blocker'))).toMatch(/actual refusal or missing contract.*what still works.*smallest supported remedy.*material choice or policy conflict/);
  } finally { process.chdir(cwd); directory.remove(); }
});

it('keeps T3 setup guidance for a verified T3 caller', async () => {
  vi.stubEnv('T3CODE_THREAD_ID', 'verified-thread');
  vi.spyOn(processes, 'probe').mockReturnValue(JSON.stringify({ thread: { threadId: 'verified-thread', archived: false } }));
  const fixture = startupFixture();
  try {
    let output = '';
    await runCli(['hello', '--config', fixture.path], text => { output += text; });
    expect(output).toContain('T3 orchestrator_capabilities');
    expect(output).toContain('contextSourcePath');
  } finally { fixture.remove(); }
});
