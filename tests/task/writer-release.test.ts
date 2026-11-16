import { startupContext } from '../../src/bootstrap/bootstrap.js';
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
  vi.stubEnv('HARNESS_RUNTIME', temp.path);
  const source = process.cwd();
  let defaultBranch = 'main';
  let repositoryResult: ReturnType<typeof processes.spawnSync> | undefined;
  let branch = 'feature', dirty = '', remote = 'a', common = '.git', marker = false, activated = false, saved = 'a';
  vi.spyOn(fs, 'existsSync').mockImplementation(path => String(path).endsWith('.verified-runtime.json') ? marker : activated);
  vi.spyOn(fs, 'realpathSync').mockReturnValue(source);
  const readFilesystem = vi.mocked(fs.readFileSync).getMockImplementation()!;
  vi.spyOn(fs, 'readFileSync').mockImplementation((path, options) => String(path).endsWith('.verified-runtime.json') ? JSON.stringify({ sha: saved }) : readFilesystem(path, options));
  const spawn = vi.mocked(processes.spawnSync).mockImplementation((_cmd, args) => {
    if (_cmd === 'gh') return repositoryResult ?? { status: 0, stdout: JSON.stringify({ default_branch: defaultBranch }) } as ReturnType<typeof processes.spawnSync>;
    const command = (args as string[]).join(' ');
    if (command.startsWith('merge-base')) return { status: 1 } as ReturnType<typeof processes.spawnSync>;
    const stdout = command === 'rev-parse HEAD' ? 'a' : command.startsWith('status') ? dirty : command.startsWith('symbolic-ref') ? branch : command === `rev-parse origin/${defaultBranch}` ? remote : common;
    return { status: 0, stdout } as ReturnType<typeof processes.spawnSync>;
  });
  const check = () => requireReleasedWriter(false, 'config/i247.yaml', 'example');
  const refused = () => expect(check).toThrow('Live writes require a verified release; use ');
  try {
    requireReleasedWriter(true, '', 'example'); expect(spawn).not.toHaveBeenCalled();
    refused(); branch = 'main'; check();
    defaultBranch = 'trunk'; refused(); branch = 'trunk'; check();
    for (const failure of [{ status: 1 }, { status: 0, error: new Error('missing gh') }, { status: 0, stdout: '{}' }, { status: 0, stdout: 'invalid' }]) {
      repositoryResult = failure as ReturnType<typeof processes.spawnSync>; refused();
    }
    repositoryResult = undefined; check();
    remote = 'b'; refused(); remote = 'a'; common = '/another/.git'; refused(); common = '.git';
    dirty = ' M src/cli/cli.ts'; refused(); dirty = '';
    branch = 'HEAD'; marker = true; refused(); activated = true; check();
    vi.stubEnv('HARNESS_RUNTIME', '');
    vi.stubEnv('I247_INVOKED_LAUNCHER', '/custom/runtime/bin/i247');
    check();
    saved = 'b';
    expect(check).toThrow('checked runtime root /custom/runtime (override with HARNESS_RUNTIME)');
    saved = 'a';
    vi.stubEnv('HARNESS_RUNTIME', temp.path);
    check();
    vi.mocked(fs.realpathSync).mockReturnValue('/another'); refused();
    vi.mocked(fs.realpathSync).mockReturnValue(source);
    vi.mocked(fs.readFileSync).mockImplementation((path, options) => String(path).endsWith('.verified-runtime.json') ? 'invalid' : readFilesystem(path, options)); refused();
    spawn.mockReturnValue({ error: new Error('missing git'), status: null } as ReturnType<typeof processes.spawnSync>); refused();
    spawn.mockReturnValue({ status: 1 } as ReturnType<typeof processes.spawnSync>); refused();
  } finally { temp.remove(); }
});

it('blocks every publishing CLI route before GitHub access and leaves reads available', () => {
  const temp = temporaryDirectory('writer-cli-');
  const config = configuration(); config.projects.example.githubReadiness!.testFixture = false;
  const path = paths.join(temp.path, 'config.json'); fs.writeFileSync(path, JSON.stringify(config));
  vi.mocked(processes.spawnSync).mockReturnValue({ status: 1 } as ReturnType<typeof processes.spawnSync>);
  const delivery = vi.spyOn(queue, 'deliverQueue').mockResolvedValue({ kind: 'deliver-queue', project: 'example', entries: [], delivered: 0, skipped: 0, remaining: 0 });
  try {
    for (const command of ['deliver-queue', 'task-assign', 'task-reconcile', 'task-start', 'task-impl', 'review', 'decide', 'task-release', 'task-ready', 'deliver', 'task-edit', 'task-new', 'github-call', 'pr-status-update', 'pr-check', 'task-deliver']) {
      const input = (command === 'github-call' ? {} : schemaDocument(command).input) as { required?: string[]; anyOf?: { required?: string[] }[] };
      const required = input.anyOf?.[0]?.required ?? input.required ?? [];
      const fields = required.filter(key => !['config', 'project', 'role', 'session'].includes(key)).flatMap(key => [`--${key}`, key === 'verdict' ? 'approve' : '1']);
      expect(() => runCli([command, ...fields, '--config', path, '--project', 'example', '--role', 'coordinator', '--session', 'probe'], () => {})).toThrow('Live writes require');
    }
    expect(delivery).not.toHaveBeenCalled();
    const write = vi.fn();
    runCli(['briefing', '--config', path, '--project', 'example', '--role', 'implementer'], write);
    expect(write).toHaveBeenCalled();
    config.projects.example.githubReadiness = undefined;
    fs.writeFileSync(path, JSON.stringify(config));
    expect(() => runCli(['task-start', '--config', path, '--project', 'example'], write)).toThrow('schema-valid input');
  } finally { temp.remove(); }
});

it('briefs an existing primary launcher until an activated verified runtime has its launcher', () => {
  const temp = temporaryDirectory('trusted-launcher-');
  const runtime = paths.join(temp.path, 'runtime');
  const primary = paths.join(temp.path, 'primary');
  const release = paths.join(runtime, 'release');
  const launcher = paths.join(runtime, 'bin/i247');
  vi.stubEnv('HARNESS_RUNTIME', runtime);
  fs.mkdirSync(paths.join(primary, 'bin'), { recursive: true });
  fs.writeFileSync(paths.join(primary, 'bin/i247'), '#!/bin/sh\n', { mode: 0o755 });
  vi.mocked(processes.spawnSync).mockImplementation((_command, args) => ({ status: 0,
    stdout: args![0] === 'status' ? '' : args![1] === 'HEAD' ? 'abc' : paths.join(primary, '.git'),
  }) as ReturnType<typeof processes.spawnSync>);
  const check = (expected: string) => {
    const source = startupContext(configuration(), 'implementer', 'example');
    const context = JSON.parse(source);
    expect(trustedLauncher()).toBe(expected);
    expect(fs.existsSync(expected)).toBe(true);
    expect(context.runtime).toContain(`'${expected}'`);
    expect(context.cleanup).toContain(`'${expected}' task-cleanup`);
    expect(context.next).toContain(`'${expected}' task-status`);
    expect(renderBriefing(source)).toContain(`runtime: '${expected}'`);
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
