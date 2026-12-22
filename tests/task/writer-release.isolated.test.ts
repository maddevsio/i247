import { startupContext, readStartupBriefing } from '../../src/bootstrap/bootstrap.js';
import { renderBriefingDetails as renderBriefing } from '../../src/bootstrap/render-briefing.js';
import * as queue from '../../src/delivery/deliver-queue.js';
import * as processes from 'node:child_process';
import * as fs from 'node:fs';
import * as paths from 'node:path';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { requireReleasedWriter, trustedLauncher } from '../../src/task/writer-release.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { schemaDocument } from '../../src/cli/command-schema.js';
import { runCli } from '../../src/cli/cli.js';
import { configuration } from '../fixtures/fixture.js';
import { readTrackedConfig } from '../../src/config/tracked-config.js';
import { coreStore } from '../../src/config/state/core-store.js';
import { registerBinding } from '../../src/config/state/bindings.js';
import { desiredRevision } from '../../src/config/state/config-adoption.js';
import { seedStoppedObligations } from '../fixtures/configuration/state-installation.js';

vi.mock('node:fs', { spy: true });
vi.mock('node:child_process', () => ({ spawnSync: vi.fn() }));
beforeEach(async () => {
  const actual = await vi.importActual<typeof fs>('node:fs');
  vi.mocked(fs.existsSync).mockImplementation(actual.existsSync);
  vi.mocked(fs.readFileSync).mockImplementation(actual.readFileSync);
  vi.mocked(fs.realpathSync).mockImplementation(actual.realpathSync);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

it('admits only clean primary main at origin/main or activated verified runtime revisions', () => {
  const temp = temporaryDirectory('writer-release-');
  vi.stubEnv('I247_RUNTIME', temp.path);
  const source = process.cwd();
  let defaultBranch = 'main';
  let repositoryResult: ReturnType<typeof processes.spawnSync> | undefined;
  let branch = 'feature', dirty = '', remote = 'a', common = '.git', marker = false, activated = false, saved = 'a';
  vi.spyOn(fs, 'existsSync').mockImplementation(path => String(path).endsWith('.verified-runtime.json') ? marker : activated && !String(path).endsWith('.package-digest'));
  vi.spyOn(fs, 'realpathSync').mockReturnValue(source);
  const readFilesystem = vi.mocked(fs.readFileSync).getMockImplementation()!;
  vi.spyOn(fs, 'readFileSync').mockImplementation((path, options) => String(path).endsWith('.verified-runtime.json') ? JSON.stringify({ sha: saved }) : readFilesystem(path, options));
  const spawn = vi.mocked(processes.spawnSync).mockImplementation((_cmd, args) => {
    if (_cmd === 'gh') return repositoryResult ?? { status: 0, stdout: JSON.stringify({ default_branch: defaultBranch }) } as ReturnType<typeof processes.spawnSync>;
    const command = (args as string[]).join(' ');
    if (command.startsWith('merge-base')) return { status: 1 } as ReturnType<typeof processes.spawnSync>;
    let stdout;
    if (command === 'rev-parse HEAD') stdout = 'a';
    else if (command.startsWith('status')) stdout = dirty;
    else if (command.startsWith('symbolic-ref')) stdout = branch;
    else if (command === `rev-parse origin/${defaultBranch}`) stdout = remote;
    else stdout = common;
    return { status: 0, stdout } as ReturnType<typeof processes.spawnSync>;
  });
  const check = () => requireReleasedWriter(false, 'i247.yaml');
  const refused = () => expect(check).toThrow('Live writes require a verified release');
  try {
    requireReleasedWriter(true, ''); expect(spawn).not.toHaveBeenCalled();
    refused(); branch = 'main'; check();
    defaultBranch = 'trunk'; refused(); branch = 'trunk'; check();
    for (const failure of [{ status: 1 }, { status: 0, error: new Error('missing gh') }, { status: 0, stdout: '{}' }, { status: 0, stdout: 'invalid' }]) {
      repositoryResult = failure as ReturnType<typeof processes.spawnSync>; refused();
    }
    repositoryResult = undefined; check();
    remote = 'b'; refused(); remote = 'a'; common = '/another/.git'; refused(); common = '.git';
    dirty = ' M src/cli/cli.ts'; refused(); dirty = '';
    branch = 'HEAD'; marker = true; refused(); activated = true; check();
    vi.stubEnv('I247_RUNTIME', '');
    vi.stubEnv('I247_INVOKED_LAUNCHER', '/custom/runtime/bin/i247');
    check();
    saved = 'b';
    expect(check).toThrow('runtime root /custom/runtime');
    saved = 'a';
    vi.stubEnv('I247_RUNTIME', temp.path);
    check();
    vi.mocked(fs.realpathSync).mockReturnValue('/another'); refused();
    vi.mocked(fs.realpathSync).mockReturnValue(source);
    vi.mocked(fs.readFileSync).mockImplementation((path, options) => String(path).endsWith('.verified-runtime.json') ? 'invalid' : readFilesystem(path, options)); refused();
    spawn.mockReturnValue({ error: new Error('missing git'), status: null } as ReturnType<typeof processes.spawnSync>); refused();
    spawn.mockReturnValue({ status: 1 } as ReturnType<typeof processes.spawnSync>); refused();
  } finally { temp.remove(); }
});

it('blocks every publishing CLI route before GitHub access and leaves reads available', async () => {
  const temp = temporaryDirectory('writer-cli-');
  const config = configuration(); config.githubReadiness!.testFixture = false;
  const path = paths.join(temp.path, 'config.json'); fs.writeFileSync(path, JSON.stringify(config));
  vi.mocked(processes.spawnSync).mockReturnValue({ status: 1 } as ReturnType<typeof processes.spawnSync>);
  const delivery = vi.spyOn(queue, 'deliverQueue').mockResolvedValue({ kind: 'deliver-queue', project: 'example', entries: [], delivered: 0, skipped: 0, remaining: 0 });
  try {
    for (const command of ['deliver-queue', 'task-assign', 'task-reconcile', 'task-start', 'task-impl', 'review', 'decide', 'task-release', 'task-ready', 'deliver', 'task-edit', 'task-new', 'github-call', 'pr-status-update', 'pr-check', 'task-deliver']) {
      const input = (command === 'github-call' ? {} : schemaDocument(command).input) as { required?: string[]; anyOf?: { required?: string[] }[] };
      const required = input.anyOf?.[0]?.required ?? input.required ?? [];
      const fields = required.filter(key => !['config', 'project', 'role', 'session'].includes(key)).flatMap(key => [`--${key}`, key === 'verdict' ? 'approve' : '1']);
      expect(() => runCli([command, ...fields, '--config', path, '--role', 'coordinator', '--session', 'probe'], () => {})).toThrow('Live writes require');
    }
    expect(delivery).not.toHaveBeenCalled();
    const write = vi.fn<(text: string) => void>();
    await runCli(['briefing', '--config', path, '--role', 'implementer'], write);
    expect(write).toHaveBeenCalled();
    config.githubReadiness = undefined;
    fs.writeFileSync(path, JSON.stringify(config));
    expect(() => runCli(['task-start', '--config', path], write)).toThrow('schema-valid input');
  } finally { temp.remove(); }
});

it('briefs an existing primary launcher until an activated verified runtime has its launcher', () => {
  const temp = temporaryDirectory('trusted-launcher-');
  const runtime = paths.join(temp.path, 'runtime');
  const primary = paths.join(temp.path, 'primary');
  const release = paths.join(runtime, 'release');
  const launcher = paths.join(runtime, 'bin/i247');
  vi.stubEnv('I247_RUNTIME', runtime);
  fs.mkdirSync(paths.join(primary, 'bin'), { recursive: true });
  fs.writeFileSync(paths.join(primary, 'bin/i247'), '#!/bin/sh\n', { mode: 0o755 });
  const gitOutput = (ref: string) => ref === 'HEAD' ? 'abc' : paths.join(primary, '.git');
  vi.mocked(processes.spawnSync).mockImplementation((_command, args) => ({ status: 0,
    stdout: args![0] === 'status' ? '' : gitOutput(args![1]),
  }) as ReturnType<typeof processes.spawnSync>);
  const check = (expected: string) => {
    const source = startupContext(configuration(), 'implementer', 'example');
    const context = readStartupBriefing(source);
    expect(trustedLauncher()).toBe(expected);
    expect(fs.existsSync(expected)).toBe(true);
    expect(context.runtime).toMatch(/^i247 /);
    expect(context.cleanup).toContain('i247 task-cleanup');
    expect(context.next).toContain('i247 task-status');
    expect(renderBriefing(source)).toContain('runtime: i247 task-start');
  };
  try {
    check(paths.join(primary, 'bin/i247'));
    fs.mkdirSync(release, { recursive: true });
    fs.symlinkSync(release, paths.join(runtime, 'current'));
    fs.writeFileSync(paths.join(release, '.verified-runtime.json'), JSON.stringify({ sha: 'abc' }));
    check(paths.join(primary, 'bin/i247'));
    fs.mkdirSync(paths.join(runtime, 'bin'));
    fs.mkdirSync(paths.join(release, 'bin'));
    fs.writeFileSync(paths.join(release, 'bin/i247'), '#!/bin/sh\n', { mode: 0o755 });
    fs.symlinkSync('../current/bin/i247', launcher);
    check(launcher);
    fs.writeFileSync(paths.join(release, '.verified-runtime.json'), JSON.stringify({ sha: 'stale' }));
    check(paths.join(primary, 'bin/i247'));
  } finally { temp.remove(); }
});

function mockDesiredWriter(file: string, original: string, state: { unrelated: string; remote: string; branch: string; tracked: boolean }) {
  const target = paths.relative(process.cwd(), file);
  vi.mocked(processes.spawnSync).mockImplementation((command, args) => {
    if (command === 'gh') return { status: 0, stdout: '{"default_branch":"main"}' } as ReturnType<typeof processes.spawnSync>;
    const words = args as string[];
    let stdout = '', status = 0;
    if (words[0] === 'status') stdout = words.includes('--') ? state.unrelated
      : (fs.readFileSync(file, 'utf8') === original ? '' : ` M ${target}`) + state.unrelated;
    else if (words[0] === 'diff') stdout = state.tracked && words.at(-1) === target ? target : '';
    else if (words[0] === 'symbolic-ref') stdout = state.branch;
    else if (words[0] === 'merge-base') status = 1;
    else if (words[1] === 'HEAD') stdout = 'released';
    else if (words[1] === 'origin/main') stdout = state.remote;
    else if (words[1] === '--git-common-dir') stdout = '.git';
    else if (words[3] === 'ls-files') stdout = '';
    else if (words.join('\0') === ['-C', fs.realpathSync(paths.dirname(file)), 'check-ignore', '--no-index', '--quiet', '--', 'managed/'].join('\0')) {
      expect(fs.readFileSync(paths.join(paths.dirname(file), '.gitignore'), 'utf8')).toBe('managed/\n');
    }
    else throw new Error(`Unexpected release command ${words.join(' ')}`);
    return { status, stdout } as ReturnType<typeof processes.spawnSync>;
  });
}

function desiredWriterConfig(root: string) {
  const config = configuration();
  config.context = Object.fromEntries(Object.entries(config.context).map(([key, path]) => [key, paths.resolve(config.root, path)]));
  for (const role of Object.values(config.roles)) role.context = role.context?.map(entry => ({ ...entry, path: paths.resolve(config.root, entry.path) }));
  config.root = root;
  config.githubReadiness!.testFixture = false;
  config.state.directory = paths.join(root, 'managed');
  config.scheduling = { command: ['unused'], alias: 'test', threads: {}, schedules: {} };
  fs.mkdirSync(paths.join(root, '.git'));
  fs.writeFileSync(paths.join(root, '.gitignore'), 'managed/\n');
  return config;
}

it('allows sequential desired target edits only on a verified writer while retaining ordinary dirty-source refusals', async () => {
  const temp = temporaryDirectory('desired-writer-', process.cwd()), external = temporaryDirectory('external-config-');
  vi.stubEnv('I247_RUNTIME', paths.join(temp.path, 'runtime'));
  const file = paths.join(temp.path, 'config.yaml'), other = paths.join(temp.path, 'other.yaml');
  const config = desiredWriterConfig(temp.path);
  const original = JSON.stringify(config);
  fs.writeFileSync(file, original); fs.writeFileSync(other, original);
  const externalFile = paths.join(external.path, 'config.yaml'); fs.writeFileSync(externalFile, original);
  const state = { unrelated: '', remote: 'released', branch: 'main', tracked: true };
  mockDesiredWriter(file, original, state);
  const flags = ['--config', file, '--role', 'coordinator', '--session', 'actual'];
  const set = (role: string) => runCli(['config', 'set', ...flags, '--key', `scheduling.schedules.${role}-tick`, '--value', JSON.stringify({
    backend: 't3', owner: role, audience: [role], timing: { kind: 'interval', intervalSeconds: 900 },
    contents: { kind: 'prompt', prompt: 'Read current status.' },
  })], () => {});
  try {
    for (const role of ['supervisor', 'coordinator']) await set(role);
    const current = readTrackedConfig(file);
    expect(Object.keys(current.scheduling!.schedules)).toEqual(['supervisor-tick', 'coordinator-tick']);
    const output = vi.fn<(text: string) => void>(), receipt = paths.join(temp.path, 'receipt.json');
    await runCli(['config', 'apply', ...flags, '--key', 'scheduling', '--format', 'json'], output);
    expect(JSON.parse(output.mock.lastCall![0])).toMatchObject({ component: 'schedule loop', applicationStatus: 'pending', restartRequired: true });
    const core = coreStore(current); core.initialize();
    registerBinding(current, 'coordinator', 'actual', 'Controlled current host receipt');
    seedStoppedObligations(current, [{ id: 'loan', source: 'Controlled loan receipt', obligation: 'Return capacity' }], 'Controlled OWNER STOP');
    const declaration = current.scheduling!.schedules['coordinator-tick'], observedAt = new Date().toISOString();
    fs.writeFileSync(receipt, JSON.stringify({ installationId: core.read()!.installation.id, scheduleId: 'coordinator-tick',
      backend: 't3', schedulerId: 'observed-host-task', source: 'Controlled host readback', observedAt, availability: 'observed',
      enabled: false, nextRunAt: null, ownerSession: 'actual', recipients: { coordinator: 'actual' },
      acceptedRevision: desiredRevision(current), timing: declaration.timing, contents: declaration.contents }));
    const bind = () => runCli(['schedule', 'bind', ...flags, '--input-file', receipt, '--format', 'json'], output);
    await bind(); expect(JSON.parse(output.mock.lastCall![0]) as unknown).toHaveProperty('changed', true);
    const bound = core.read()!;
    expect(Object.values(bound.schedules!)).toMatchObject([{ schedulerId: 'observed-host-task', ownerSession: 'actual', enabled: false }]);
    await bind(); expect(JSON.parse(output.mock.lastCall![0]) as unknown).toHaveProperty('changed', false);
    expect(core.read()).toEqual(bound);
    expect(bound).toMatchObject({ stop: { active: true }, pending: [{ id: 'loan' }] });
    const before = fs.readFileSync(file, 'utf8');
    const scoped = (path = file) => requireReleasedWriter(false, path, 'desired-config');
    expect(() => requireReleasedWriter(false, file)).toThrow('Live writes require');
    expect(() => scoped(other)).toThrow('Live writes require');
    expect(() => scoped(externalFile)).toThrow('Live writes require');
    expect(() => scoped(paths.join(temp.path, 'missing.yaml'))).toThrow('Live writes require');
    for (const dirty of [' M src/cli/cli.ts', ' M another-config.yaml']) {
      state.unrelated = dirty; expect(() => set('coordinator')).toThrow('Live writes require');
    }
    state.unrelated = ''; state.tracked = false; expect(scoped).toThrow('Live writes require'); state.tracked = true;
    state.remote = 'unapproved'; expect(() => set('coordinator')).toThrow('Live writes require'); state.remote = 'released';
    state.branch = 'feature'; expect(scoped).toThrow('Live writes require'); state.branch = 'main';
    expect(fs.readFileSync(file, 'utf8')).toBe(before);
    scoped();
  } finally { temp.remove(); external.remove(); }
});

it('admits a locally activated package through upstream changes and refuses mismatched provenance', () => {
  const temp = temporaryDirectory('package-writer-');
  const root = process.cwd();
  const launcher = paths.join(temp.path, 'bin/i247');
  const sha = 'a'.repeat(40);
  const digest = 'd'.repeat(64);
  const files = new Map<string, string>([
    [paths.join(temp.path, 'current'), root],
    [launcher, paths.join(root, 'bin/i247')],
    [paths.join(root, '.package-digest'), digest],
    [paths.join(root, 'package.json'), JSON.stringify({ name: 'i247', version: '0.2.0' })],
    [paths.join(root, 'dist/release.json'), JSON.stringify({ sha })],
  ]);
  vi.stubEnv('I247_RUNTIME', temp.path);
  vi.mocked(fs.existsSync).mockImplementation(path => files.has(String(path)));
  vi.mocked(fs.realpathSync).mockImplementation(path => files.get(String(path))!);
  vi.mocked(fs.readFileSync).mockImplementation(path => files.get(String(path))!);
  const spawn = vi.mocked(processes.spawnSync);
  const admit = () => requireReleasedWriter(false, 'i247.yaml');
  const receipt = paths.join(root, '.package-identity.json');
  try {
    spawn.mockClear();
    admit(); // A legacy package installed through v0.1.0.
    files.set(receipt, JSON.stringify({ sha, digest, version: '0.2.0' }));
    for (const upstream of ['advanced', 'diverged']) {
      spawn.mockReturnValue({ status: 0, stdout: upstream } as ReturnType<typeof processes.spawnSync>);
      admit();
      expect(trustedLauncher()).toBe(launcher);
    }
    expect(spawn).not.toHaveBeenCalled();
    spawn.mockReturnValue({ status: 1 } as ReturnType<typeof processes.spawnSync>);
    const installed = paths.join(temp.path, 'release');
    for (const name of ['.package-digest', '.package-identity.json', 'package.json', 'dist/release.json']) {
      files.set(paths.join(installed, name), files.get(paths.join(root, name))!);
    }
    files.set(paths.join(temp.path, 'current'), installed);
    files.set(launcher, paths.join(installed, 'bin/i247'));
    expect(admit).toThrow(`rerun the original command with '${launcher}'`);
    files.set(paths.join(temp.path, 'current'), root);
    files.set(launcher, paths.join(root, 'bin/i247'));
    files.set(receipt, JSON.stringify({ sha: 'b'.repeat(40), digest, version: '0.2.0' }));
    expect(admit).toThrow('Live writes require');
    files.set(paths.join(root, '.package-digest'), 'unverified');
    expect(admit).toThrow('Live writes require');
    files.delete(paths.join(temp.path, 'current'));
    expect(admit).toThrow('Live writes require');
  } finally { temp.remove(); }
});
