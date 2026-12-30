import { z } from 'zod';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { stringify } from 'yaml';
import { join } from 'node:path';
import { commandCatalog } from '../../src/cli/command-catalog.js';
import { runCli } from '../../src/cli/cli.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import * as processes from '../../src/onboarding/process.js';
import * as runtime from '../../src/runtime/loaded-runtime.js';
import * as labelInventory from '../../src/bootstrap/config-labels.js';
import { startupFixture } from '../fixtures/onboarding/startup.js';

beforeEach(() => { vi.spyOn(labelInventory, 'observedLabelNames').mockReturnValue(new Set()); });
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
      expect(discovered).toContain('next: i247 startup');
      const empty = join(fixture.root, 'empty'); mkdirSync(empty); process.chdir(empty);
      let missing = '';
      await runCli(['hello'], text => { missing += text; });
      expect(missing).toContain(`next: i247 startup --config '${fixture.path}'`);
    } finally { process.chdir(cwd); }
    const absent = join(fixture.root, 'absent config.yaml');
    let selected = '';
    await runCli(['hello', '--config', absent, '--format', 'json'], text => { selected += text; });
    expect(JSON.parse(selected)).toMatchObject({ route: 'setup', config: absent, next: `i247 setup --config '${absent}'` });
    selected = '';
    await runCli(['hello', '--config', fixture.path, '--format', 'json'], text => { selected += text; });
    expect(JSON.parse(selected) as unknown).toHaveProperty('next', `i247 startup --config '${fixture.path}'`);
    let textOutput = '';
    await runCli(['hello', '--config', fixture.path], text => { textOutput += text; });
    expect(textOutput).toContain('next: i247 startup');
    const unprepared = join(fixture.root, 'unprepared.yaml');
    writeFileSync(unprepared, stringify({ ...fixture.config, githubReadiness: undefined }));
    let guidance = '';
    await runCli(['setup', '--config', unprepared], text => { guidance += text; });
    expect(guidance).toContain(`next: i247 config check --config '${unprepared}' --bindings\nUse the report even if the check exits nonzero and continue independent setup checks.`);
    const invalid = join(fixture.root, 'invalid.yaml');
    writeFileSync(invalid, 'invalid: true');
    for (const [path, next] of [[join(fixture.root, 'missing.yaml'), 'i247 init --draft'], [invalid, 'i247 config check'], [fixture.path, 'i247 startup']]) {
      let result = '';
      await runCli(['setup', '--config', path, '--format', 'json'], text => { result += text; });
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
  vi.spyOn(runtime, 'loadedRuntime').mockReturnValue(undefined);
  const directory = temporaryDirectory('hello-unconfigured-');
  const cwd = process.cwd();
  try {
    process.chdir(directory.path);
    let output = '';
    await runCli(['setup', '--format', 'json'], text => { output += text; });
    expect(JSON.parse(output) as unknown).toHaveProperty('next', `cd '${directory.path}' && i247 init --draft`);
    const { steps } = helloPlan.parse(JSON.parse(output));
    const ciGuidance = steps.find(step => step.includes('Verify exact-candidate dispatch'));
    expect(ciGuidance).toMatch(/^Run i247 version with the verified launcher.*against docs\/manual-ci\.md#install-the-target-workflow.*use examples\/ci\/check\.yml/);
    expect(ciGuidance).not.toContain('https://');
    expect(steps.join(' ')).toMatch(/init --draft.*profile catalog.*exits nonzero.*no commits.*suggestedBase SHA/s);
    expect(steps.join(' ')).toMatch(/missing quota telemetry.*continue identity.*incomplete settings.*defer only.*ambiguous accounts.*exact choices.*confirmed sign-out.*supported alternatives.*missing authorization or decision/is);
    expect(steps.find(step => step.includes("local i247 state report"))).toMatch(/nested files.*root-anchored patterns.*rerun setup/);
    expect(steps.find(step => step.includes('material blocker'))).toMatch(/actual refusal or missing contract.*what still works.*smallest supported remedy.*material choice or policy conflict/);
  } finally { process.chdir(cwd); directory.remove(); }
});

it('pins both setup CI links to the loaded runtime source revision', async () => {
  const fixture = startupFixture();
  const sha = 'a'.repeat(40);
  vi.spyOn(runtime, 'loadedRuntime').mockReturnValue({ sha, root: fixture.root, activeAtStartup: true });
  try {
    let output = '';
    await runCli(['setup', '--config', fixture.path, '--format', 'json'], text => { output += text; });
    const { steps } = helloPlan.parse(JSON.parse(output));
    const ciGuidance = steps.find(step => step.includes('Verify exact-candidate dispatch'));
    const source = `https://github.com/maddevsio/i247/blob/${sha}/`;
    expect(ciGuidance).toContain(`${source}docs/manual-ci.md#install-the-target-workflow`);
    expect(ciGuidance).toContain(`${source}examples/ci/check.yml`);
  } finally { fixture.remove(); }
});

it('keeps T3 setup guidance for a verified T3 caller', async () => {
  vi.stubEnv('T3CODE_THREAD_ID', 'verified-thread');
  vi.spyOn(processes, 'probe').mockReturnValue(JSON.stringify({ thread: { threadId: 'verified-thread', archived: false } }));
  const fixture = startupFixture();
  try {
    let output = '';
    await runCli(['setup', '--config', fixture.path], text => { output += text; });
    expect(output).toContain('T3 orchestrator_capabilities');
    expect(output).toContain('contextSourcePath');
  } finally { fixture.remove(); }
});

it.each(['orca', 'conflict'])('uses applicable setup guidance for %s indicators', async mode => {
  const fixture = startupFixture();
  try {
    const orca = join(fixture.root, 'orca-ide');
    writeFileSync(orca, '', { mode: 0o700 });
    vi.stubEnv('ORCA_CLI_COMMAND', orca);
    vi.stubEnv('ORCA_AGENT_SESSION_ID', 'native');
    vi.stubEnv('T3CODE_THREAD_ID', mode === 'conflict' ? 't3-thread' : undefined);
    const probe = vi.spyOn(processes, 'probe').mockReturnValue(JSON.stringify({
      ok: true, result: { runtime: { state: 'ready', reachable: true }, caller: { live: true, orcaSessionId: 'native' } },
    }));
    let output = '';
    await runCli(['setup', '--config', fixture.path], text => { output += text; });
    expect(output).toContain(mode === 'orca' ? 'ade: orca' : 'Conflicting T3 and Orca caller indicators');
    expect(output).not.toContain('orchestrator_capabilities');
    if (mode === 'conflict') expect(probe).not.toHaveBeenCalled();
    else expect(probe.mock.calls.every(([command]) => command === orca)).toBe(true);
  } finally { fixture.remove(); }
});

it('shows unavailable Git ignore evidence as unknown and routes to a read-only checkout check', async () => {
  const fixture = startupFixture();
  try {
    rmSync(join(fixture.root, '.git'), { recursive: true });
    const config = ['--config', fixture.path];
    const check = `git -C '${fixture.root}' rev-parse --show-toplevel`;
    let human = '';
    await runCli(['hello', ...config], text => { human += text; });
    expect(human).toContain('Git ignore evidence is unknown.');
    expect(human).toContain(check);
    let json = '';
    await runCli(['hello', ...config, '--format', 'json'], text => { json += text; });
    const plan = helloPlan.parse(JSON.parse(json));
    expect(plan.next).toBe(`i247 setup --config '${fixture.path}'`);
    expect(plan.steps.join(' ')).toContain(check);
    let setup = '';
    await runCli(['setup', ...config], text => { setup += text; });
    expect(setup).toContain(`next: ${check}`);
    expect(setup).not.toContain('suggested ignore pattern');
  } finally { fixture.remove(); }
});
