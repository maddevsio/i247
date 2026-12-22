import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { stringify } from 'yaml';
import { z } from 'zod';
import { coreStateSchema } from '../../src/config/state/schema.js';
import { schedulingSchema } from '../../src/config/schedule-config.js';
import { missingStateGuidance, renderMissingState } from '../../src/state/missing-guidance.js';
import { resetState } from '../../src/state/maintenance.js';
import { mainOutput } from '../fixtures/input/main-output.js';
import { stateInstallation, stoppedInstallation } from '../fixtures/configuration/state-installation.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import * as writer from '../../src/task/writer-release.js';

const observedPath = z.object({ path: z.string(), status: z.string(), reason: z.string().optional(),
  identity: z.object({ status: z.string(), reason: z.string().optional() }).optional(),
  relocation: coreStateSchema.shape.relocation });
const statusOutput = z.object({ missingState: z.object({ directory: observedPath, paths: z.array(observedPath), command: z.string().optional() }) });

function inspect(s: ReturnType<typeof stateInstallation>) {
  const run = mainOutput();
  return (...args: string[]) => run('state', 'status', '--config', s.file, ...args);
}

it.each([false, true])('guides a new installation through explicit initialization, empty directory %s', async empty => {
  const s = stateInstallation(), directory = s.store.directory;
  s.config.githubReadiness!.testFixture = true;
  writeFileSync(s.file, stringify(s.config));
  vi.stubEnv('I247_INVOKED_LAUNCHER', '/fixture path/bin/i247');
  onTestFinished(() => { vi.unstubAllEnvs(); });
  if (empty) mkdirSync(directory, { mode: 0o700 });
  const run = inspect(s);
  const text = (await run()).stdout;
  expect(text).toContain(`Config: ${s.file}\nState directory: ${directory} (${empty ? 'found, empty' : 'not found'})`);
  expect(text).toContain(`Checked ${directory}/state.json — not found`);
  expect(text).toContain(`'/fixture path/bin/i247' state initialize --config '${s.file}'`);
  const report = statusOutput.parse(JSON.parse((await run('--format', 'json')).stdout)).missingState;
  expect(report.paths).toEqual([join(directory, 'state.json'), directory + '.snapshot', directory + '.recovery-original']
    .map(path => ({ path, status: 'not found' })));
  expect(report.command).toContain("--value 'acknowledge-unknown:consumer'");
  expect(existsSync(directory)).toBe(empty);
  expect(existsSync(join(directory, 'state.json'))).toBe(false);
  const result = await mainOutput()('state', 'initialize', '--config', s.file,
    '--role', 'coordinator', '--session', 'setup-chat', '--value', 'acknowledge-unknown:consumer');
  expect(result.stdout).toContain('inspect any remaining reconciliation hold');
  expect((await run()).stdout).toContain('Observe existing obligations and writer/guard inventory. Reconcile with state reconcile');
  expect(s.store.read()?.recovery).toMatchObject({ hold: true, status: 'unknown' });
});

it('reports a verified unique snapshot and refuses to pick a conflicting candidate', async () => {
  const s = stoppedInstallation(), directory = s.store.directory, snapshot = directory + '.snapshot';
  resetState(s.config, 'all', 'destroy:consumer:all', []);
  rmSync(join(directory, 'state.json'));
  const run = inspect(s);
  let report = statusOutput.parse(JSON.parse((await run('--format', 'json')).stdout)).missingState;
  expect(report).toMatchObject({ command: asymmetric.stringContaining(`state restore --config '${s.file}' --value '${snapshot}'`),
    paths: [{ status: 'not found' }, { path: snapshot, status: 'found', identity: { status: 'matches' } }, { status: 'not found' }] });
  expect((await run()).stdout).toContain(`Checked ${snapshot} — found · identity matches`);
  const saved = join(snapshot, 'state.json'), original = readFileSync(saved, 'utf8');
  const state = coreStateSchema.parse(JSON.parse(original));
  state.installation.root = '/previous/project';
  writeFileSync(saved, JSON.stringify(state));
  report = statusOutput.parse(JSON.parse((await run('--format', 'json')).stdout)).missingState;
  expect(report.paths[1].identity).toMatchObject({ status: 'conflicts', reason: `root mismatch (saved /previous/project; selected ${s.config.root})` });
  const text = (await run()).stdout;
  expect(text).toContain('root mismatch (saved /previous/project');
  expect(text).toContain('decide which state to use within your existing authorization');
  expect(text).not.toContain('state restore --config');
  expect(readFileSync(saved, 'utf8')).toBe(JSON.stringify(state));
  expect(existsSync(join(directory, 'state.json'))).toBe(false);
});

it('exposes an unverifiable recovery path and skipped reads for an unsafe active path', async () => {
  const s = stateInstallation(), directory = s.store.directory;
  symlinkSync('/uninspected-target', directory + '.snapshot');
  const run = inspect(s);
  const unknown = statusOutput.parse(JSON.parse((await run('--format', 'json')).stdout)).missingState;
  expect(unknown.paths[1]).toMatchObject({ status: 'could not verify', reason: asymmetric.stringContaining('symlink refused') });
  expect((await run()).stdout).not.toContain('state initialize --config');
  symlinkSync('/uninspected-directory', directory);
  const unsafe = statusOutput.parse(JSON.parse((await run('--format', 'json')).stdout)).missingState;
  expect(unsafe.directory.status).toBe('could not verify');
  expect(unsafe.paths.map(path => path.status)).toEqual(['not checked', 'not checked', 'not checked']);
  expect((await run()).stdout).toContain(`Checked ${directory}.snapshot — not checked`);
});

function expectBootstrapRuntime() {
  const runtime = temporaryDirectory('state-bootstrap-runtime-');
  vi.stubEnv('I247_RUNTIME', runtime.path);
  const writerCheck = vi.spyOn(writer, 'needsVerifiedWriter').mockReturnValue(true);
  onTestFinished(() => {
    writerCheck.mockRestore();
    vi.unstubAllEnvs();
    runtime.remove();
  });
  return `I247_RUNTIME='${runtime.path}' bash -s --`;
}

it('uses native host guidance and makes an interrupted write visible', () => {
  const installer = expectBootstrapRuntime();
  const s = stateInstallation(), active = join(s.store.directory, 'state.json');
  const caller = { backend: 'orca', sessionId: 'unbound-chat', send: false } as const;
  const bootstrap = missingStateGuidance(s.config, caller);
  expect(bootstrap.command).toContain(installer);
  expect(bootstrap.next).toContain("'<actual-Orca-session-id>'");
  s.store.initialize();
  const staged = join(s.store.directory, 'interrupted.tmp');
  renameSync(active, staged);
  const report = missingStateGuidance(s.config, caller);
  expect(report.paths[3]).toMatchObject({ path: staged, status: 'found', reason: 'Interrupted atomic write candidate', identity: { status: 'matches' } });
  expect(renderMissingState(report)).not.toContain('state initialize --config');
  expect(existsSync(staged)).toBe(true);
});

it('uses the actual host ID when the authorized role has a matching configuration pin', () => {
  const installer = expectBootstrapRuntime();
  const s = stateInstallation();
  s.config.scheduling = schedulingSchema.parse({ command: ['t3'], schedules: {}, threads: { coordinator: 'operator-live' } });
  const report = missingStateGuidance(s.config, { backend: 't3', sessionId: 'operator-live' });
  expect(report.authority).toBe('Verified current session operator-live for coordinator.');
  expect(report.command).toContain(installer);
  expect(report.next).toContain("--role 'coordinator' --session 'operator-live'");
});

it('uses the activated package launcher to initialize from an unverified checkout', () => {
  expectBootstrapRuntime();
  const runtime = process.env.I247_RUNTIME!;
  const released = join(runtime, 'release');
  const launcher = join(runtime, 'bin/i247');
  const sha = 'a'.repeat(40), digest = 'd'.repeat(64);
  mkdirSync(join(released, 'bin'), { recursive: true });
  mkdirSync(join(released, 'dist'));
  mkdirSync(join(runtime, 'bin'));
  writeFileSync(join(released, 'bin/i247'), '');
  writeFileSync(join(released, 'package.json'), JSON.stringify({ name: 'i247', version: '0.2.0' }));
  writeFileSync(join(released, 'dist/release.json'), JSON.stringify({ sha }));
  writeFileSync(join(released, '.package-digest'), digest);
  writeFileSync(join(released, '.package-identity.json'), JSON.stringify({ sha, digest, version: '0.2.0' }));
  symlinkSync(released, join(runtime, 'current'));
  symlinkSync(join(released, 'bin/i247'), launcher);
  const s = stateInstallation();
  const report = missingStateGuidance(s.config, { backend: 't3', sessionId: 'operator-live' });
  expect(report.command).toContain(`'${launcher}' state initialize --config '${s.file}' --role 'supervisor'`);
});

it('retains evidence of a verified installation with an incomplete snapshot manifest', () => {
  const s = stoppedInstallation(), directory = s.store.directory, snapshot = directory + '.snapshot';
  resetState(s.config, 'all', 'destroy:consumer:all', []);
  rmSync(join(directory, 'state.json'));
  rmSync(join(snapshot, 'snapshot.json'));
  const report = missingStateGuidance(s.config);
  expect(report.paths[1]).toMatchObject({ path: snapshot, status: 'found', identity: { status: 'matches' },
    reason: asymmetric.stringContaining('Snapshot verification failed') });
  expect(report.command).toContain('state check');
});

it('retains conflicting configuration binding evidence and a recorded relocation from saved originals', () => {
  const s = stateInstallation(), directory = s.store.directory;
  s.store.initialize();
  s.store.update((state, save) => {
    state!.bindings.coordinator = { threadId: 'saved-chat', source: 'host receipt', observedAt: new Date().toISOString(), status: 'registered' };
    state!.relocation = { from: directory, to: directory + '-new', config: s.file };
    save(state!);
  });
  renameSync(directory, directory + '.recovery-original');
  s.config.scheduling = schedulingSchema.parse({ command: ['t3'], schedules: {}, threads: { coordinator: 'saved-chat' } });
  expect(missingStateGuidance(s.config).paths[2].identity?.status).toBe('matches');
  s.config.scheduling.threads.coordinator = 'selected-chat';
  const report = missingStateGuidance(s.config);
  expect(report.paths[2]).toMatchObject({ path: directory + '.recovery-original', status: 'found',
    identity: { status: 'conflicts', reason: 'binding coordinator mismatch (saved t3 saved-chat; selected t3 selected-chat)' },
    reason: asymmetric.stringContaining(directory + '-new') });
  expect(report.command).toContain('state check');
});

it('preserves directory admission and leaves incomplete observations unresolved', () => {
  const s = stateInstallation(), directory = s.store.directory;
  mkdirSync(directory, { mode: 0o755 });
  expect(missingStateGuidance(s.config).directory.reason).toContain('not private');
  writeFileSync(join(directory, 'unknown'), '');
  s.config.state.maxFiles = 0;
  const limited = missingStateGuidance(s.config);
  expect(limited.directory.reason).toContain('inventory incomplete');
  expect(limited.command).toContain('state check');
  rmSync(directory, { recursive: true });
  s.config.state.directory = 'unignored';
  expect(missingStateGuidance(s.config).next).toContain('Managed state directory must be ignored');
  writeFileSync(join(s.config.root, 'unignored'), '');
  expect(missingStateGuidance(s.config).directory.reason).toBe('Expected a directory');
});

it('distinguishes empty, unsupported, and incomplete recovery originals', () => {
  const s = stateInstallation(), directory = s.store.directory + '.recovery-original';
  const record = join(directory, 'state.json');
  mkdirSync(directory, { mode: 0o700 });
  expect(missingStateGuidance(s.config).paths[2].identity?.reason).toContain('Record unavailable');
  writeFileSync(record, '{"schemaVersion":2}');
  expect(missingStateGuidance(s.config).paths[2]).toMatchObject({
    status: 'found', reason: asymmetric.stringContaining('Unsupported managed state schema version'),
  });
  rmSync(directory, { recursive: true });
  const initialized = s.store.initialize().state;
  initialized.installation.config = null;
  renameSync(s.store.directory, directory);
  writeFileSync(record, JSON.stringify(initialized));
  expect(missingStateGuidance(s.config).paths[2].identity?.reason).toContain('Installation identity is incomplete');
});

it('identifies an observed unrelated artifact without inferring installation identity', () => {
  const s = stateInstallation();
  mkdirSync(s.store.directory, { mode: 0o700 });
  const artifact = join(s.store.directory, 'unrecognized');
  writeFileSync(artifact, '');
  const report = missingStateGuidance(s.config);
  expect(report.paths[3]).toEqual({ path: artifact, status: 'found' });
  expect(renderMissingState(missingStateGuidance(structuredClone(s.config)))).toContain('Config: unverified');
  expect(report.command).toContain('state check');
});

it('shows parser-retained relocation from an invalid core without recommending a write', async () => {
  const s = stateInstallation(), directory = s.store.directory;
  const { state } = s.store.initialize();
  const relocation = { from: directory, to: directory + '-new', config: join(s.temp.path, 'relocated.yaml') };
  const active = join(directory, 'state.json');
  const invalid = JSON.stringify({ ...state, pending: 'invalid', relocation });
  writeFileSync(active, invalid);
  const run = inspect(s);
  const report = statusOutput.parse(JSON.parse((await run('--format', 'json')).stdout)).missingState;
  expect(report.paths[0]).toMatchObject({ path: active, status: 'found', identity: { status: 'could not verify' }, relocation });
  expect(report.command).toContain('state check');
  const text = (await run()).stdout;
  expect(text).toContain('Invalid managed state schema');
  expect(text).toContain(`Recorded maintenance: ${JSON.stringify(relocation)}`);
  expect(text).not.toContain('state initialize --config');
  expect(text).not.toContain('state restore --config');
  expect(readFileSync(active, 'utf8')).toBe(invalid);
  expect(existsSync(relocation.to)).toBe(false);
});
