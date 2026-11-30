import * as timers from 'node:timers/promises';
import * as processes from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { stringify } from 'yaml';
import * as native from '../../src/runtime/cli-command.js';
import { workflowDatabasePath } from '../../src/config/state/workflow-migrations.js';
import { runCli } from '../../src/cli/cli.js';
import { activateRuntime } from '../../src/runtime/harness-runtime.js';
import { readWorkflowTaskState, saveWorkflowDecision, stopManagement } from '../../src/runtime/management-state.js';
import { recordFixtureWorkflowCandidate, selectFixtureDecisionRoles } from '../fixtures/onboarding/workflow-decisions.js';
import { withStartupFixture } from '../fixtures/onboarding/startup.js';

vi.mock('node:child_process', { spy: true });
vi.mock('node:timers/promises', { spy: true });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

const sha = 'a'.repeat(40);
const reviewUrl = 'https://github.com/team/target/pull/17#issuecomment-1';

async function recoveryFixture(action: (fixture: Awaited<ReturnType<typeof prepareRecovery>>) => Promise<void>) {
  await withStartupFixture(async ({ config, path, root }) => {
    await action(await prepareRecovery(config, path, root));
  });
}

async function prepareRecovery(config: Parameters<typeof selectFixtureDecisionRoles>[0], path: string, root: string) {
  const contract = selectFixtureDecisionRoles(config, { issue: 878, environment: 'fixture', project: 't3-project', scopeLabel: 'Approved' });
  writeFileSync(path, stringify(config));
  const { key, assignment, candidate } = await recordFixtureWorkflowCandidate(config, path, {
    runId: 'parent', issue: 878, requirements: 'scope',
    worker: { threadId: 'implementer', environment: 'fixture' },
    candidate: { pr: 17, head: sha, repository: contract.repository },
  });

  const release = join(root, 'release-legacy'), previous = join(root, 'previous');
  const launcher = join(release, 'bin', 'i247.mjs');
  vi.stubEnv('HARNESS_RUNTIME', root);
  mkdirSync(join(release, 'bin'), { recursive: true });
  writeFileSync(launcher, '');
  writeFileSync(join(release, '.exact-ci-decisions'), 'exact-ci\n');
  writeFileSync(join(release, '.verified-runtime.json'), JSON.stringify({ sha }));
  symlinkSync(release, join(root, 'current'));
  for (const label of ['second', 'third']) activateRuntime(root, candidate => {
    writeFileSync(join(candidate, '.exact-ci-decisions'), 'exact-ci\n');
    return label;
  }, () => {});
  const runtime = await mockNativeRecovery(path, launcher, release, previous, root);
  const output = vi.fn<(value: string) => void>();
  const args = ['start', '--mode', 'recover-decision', '--config', path, '--issue', '878', '--pr', '17', '--sha', sha, '--format', 'json'];
  const recover = (flags = args) => runCli(flags, output);
  const refusesWithRestoredSlot = async (message: string) => {
    const pointer = readlinkSync(previous);
    await expect(recover()).rejects.toThrow(message);
    expect(readlinkSync(previous)).toBe(pointer);
  };
  return { recover, refusesWithRestoredSlot, args, config, key, output, runtime, previous, legacy: release, root, path, assignment, candidate };
}

async function mockNativeRecovery(path: string, launcher: string, release: string, previous: string, root: string) {
  const initial = { status: 'paused', resumes: 0, systemRole: 'system', failResume: false, head: sha, progress: 'running', runId: 'child', threadId: 'reviewer', environmentId: null as string | null, briefingRead: true, failedStep: true, retired: false, foreignChild: false, briefingEnvironment: null as string | null, briefingText: '', dirty: false };
  const statePath = join(root, 'steps.json');
  writeFileSync(statePath, JSON.stringify(initial));
  const { spawnSync } = await vi.importActual<typeof processes>('node:child_process');
  vi.spyOn(processes, 'spawnSync').mockImplementation((file, args, options) => {
    if (options?.cwd !== release && options?.cwd !== process.cwd()) return spawnSync(file, args, options);
    const status = read().dirty ? ' M src/runtime.ts' : '';
    const stdout = Array.isArray(args) && args[0] === 'rev-parse' ? sha : status;
    return { status: 0, stdout } as ReturnType<typeof spawnSync>;
  });
  const text = `Read AGENTS.md and use Node.js to run the i247 launcher at ${JSON.stringify(launcher)} with arguments briefing --role reviewer --issue 878 --config ${JSON.stringify(path)} --section all.`;
  const fixture = new URL('./fixtures/workflow-recovery-process.mjs', import.meta.url);
  vi.spyOn(native, 'cliCommand').mockReturnValue([process.execPath, fixture.pathname, statePath, JSON.stringify({ text, reviewUrl, release, previous })]);
  const read = () => JSON.parse(readFileSync(statePath, 'utf8')) as typeof initial;
  const edit = (changes: Partial<typeof initial>) => writeFileSync(statePath, JSON.stringify({ ...read(), ...changes }));
  return { read, edit };
}

it('recovers the original pre-pin decision after two rotations and revokes the temporary admission', async () => {
  await recoveryFixture(async ({ recover, runtime, root, previous, output, config, path, key, assignment, candidate }) => {
    await saveWorkflowDecision(config, key, assignment, candidate, {
      purpose: 'review', revision: { base: 'b'.repeat(40), tested: 'c'.repeat(40) },
      thread: { threadId: 'reviewer', environment: 'fixture' }, verdict: 'changes', notes: 'Prior exact decision.',
    }, reviewUrl);
    const database = new (process.getBuiltinModule('node:sqlite').DatabaseSync)(workflowDatabasePath(config));
    try { database.exec('DROP TABLE workflow_runtime_pin; UPDATE workflow_schema SET revision = 7'); }
    finally { database.close(); }
    const saved = readlinkSync(previous), current = readlinkSync(join(root, 'current'));
    await recover();
    expect(JSON.parse(output.mock.lastCall![0])).toEqual({ run: 'child', approved: false, publication: reviewUrl });
    expect(readlinkSync(previous)).toBe(saved);
    expect(readlinkSync(join(root, 'current'))).toBe(current);
    expect(existsSync(join(root, 'decision-recovery.json'))).toBe(false);
    await expect(recover()).rejects.toThrow('no paused decision checkpoint');
    expect(runtime.read().resumes).toBe(1);
    expect(readWorkflowTaskState(config, path, 878)?.decisions[0]?.publication).toBe(reviewUrl);
  });
});

it('rejects substituted authority and restores the previous slot after a failed resume', async () => {
  await recoveryFixture(async ({ recover, refusesWithRestoredSlot, runtime, config, key }) => {
    runtime.edit({ systemRole: 'user' });
    await expect(recover()).rejects.toThrow('unique original release');
    runtime.edit({ systemRole: 'system' });
    runtime.edit({ head: 'b'.repeat(40) });
    await expect(recover()).rejects.toThrow('does not match the recorded head');
    runtime.edit({ head: sha });
    expect(runtime.read().resumes).toBe(0);
    runtime.edit({ failResume: true });
    await refusesWithRestoredSlot('native resume failed');
    const afterResume = runtime.read();
    await stopManagement(config, key);
    await expect(recover()).rejects.toThrow('STOP is active');
    expect(runtime.read()).toEqual(afterResume);
  });
});

it('restores an interrupted loan before inspecting T3 and preserves an absent previous pointer', async () => {
  await recoveryFixture(async ({ recover, root, legacy, previous, runtime }) => {
    rmSync(previous);
    symlinkSync(legacy, previous);
    writeFileSync(join(root, 'decision-recovery.json'), JSON.stringify({ previous: null }));
    runtime.edit({ systemRole: 'user' });
    await expect(recover()).rejects.toThrow('unique original release');
    expect(existsSync(previous)).toBe(false);
    runtime.edit({ systemRole: 'system' });
    await recover();
    expect(existsSync(previous)).toBe(false);
  });
});

it('requires a selected installation, exact candidate and matching native decision thread', async () => {
  await recoveryFixture(async ({ recover, path, config, args, runtime }) => {
    await expect(recover(['start', '--mode', 'recover-decision'])).rejects.toThrow('Select the existing workflow installation');
    writeFileSync(path, stringify({ ...config, t3: undefined }));
    await expect(recover()).rejects.toThrow('requires a configured T3 installation');
    writeFileSync(path, stringify(config));
    const wrongPr = args.map(value => value === '17' ? '18' : value);
    await expect(recover(wrongPr)).rejects.toThrow('requires the recorded issue, PR and exact candidate head');
    runtime.edit({ briefingEnvironment: 'foreign', environmentId: 'foreign' });
    await expect(recover()).rejects.toThrow('configured environment');
    runtime.edit({ briefingEnvironment: 'fixture', environmentId: 'fixture' });
    await recover(args.slice(0, -2));
  });
});

it('rejects an unrelated briefing path and any unverifiable legacy source', async () => {
  await recoveryFixture(async ({ recover, path, legacy, runtime }) => {
    runtime.edit({ briefingText: `Read AGENTS.md and use Node.js to run the i247 launcher at "/tmp/release-other/bin/i247.mjs" with arguments briefing --role reviewer --issue 878 --config ${JSON.stringify(path)} --section all.` });
    await expect(recover()).rejects.toThrow('does not point to a retained release');
    runtime.edit({ briefingText: '' });
    const policy = join(legacy, '.exact-ci-decisions');
    rmSync(policy);
    await expect(recover()).rejects.toThrow('predates exact-CI decision receipts');
    writeFileSync(policy, '');
    runtime.edit({ dirty: true });
    await expect(recover()).rejects.toThrow('fails retained source verification');
    expect(runtime.read().resumes).toBe(0);
  });
});

it('restores the slot when T3 changes or fails the resumed checkpoint', async () => {
  await recoveryFixture(async ({ recover, refusesWithRestoredSlot, runtime }) => {
    runtime.edit({ briefingRead: false });
    await expect(recover()).rejects.toThrow('no confirmed briefing');
    runtime.edit({ briefingRead: true, threadId: 'other' });
    await expect(recover()).rejects.toThrow('paused decision receipt on the briefed thread');
    runtime.edit({ threadId: 'reviewer', progress: undefined });
    await expect(recover()).rejects.toThrow('did not complete the resumed decision checkpoint');
    runtime.edit({ status: 'paused', resumes: 0, progress: 'running', foreignChild: true });
    await refusesWithRestoredSlot('confirmed T3 task changed');
  });
});

it('bounds the recovery window when the resumed checkpoint keeps running', async () => {
  await recoveryFixture(async ({ refusesWithRestoredSlot, runtime }) => {
    let elapsed = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => elapsed);
    vi.spyOn(timers, 'setTimeout').mockImplementation(async () => { elapsed = 60_000; });
    runtime.edit({ progress: 'waiting' });
    await refusesWithRestoredSlot('Timed out waiting for the resumed decision checkpoint');
  });
});

it('requires the recoverer itself to be the current verified runtime on live configurations', async () => {
  await recoveryFixture(async ({ recover, config, path, root, runtime }) => {
    config.githubReadiness!.testFixture = false;
    writeFileSync(path, stringify(config));
    const slot = join(root, 'current');
    await expect(recover()).rejects.toThrow('requires the current verified runtime');
    rmSync(slot);
    symlinkSync(process.cwd(), slot);
    await expect(recover()).rejects.toThrow('fails retained source verification');
    expect(runtime.read().resumes).toBe(0);
  });
});
