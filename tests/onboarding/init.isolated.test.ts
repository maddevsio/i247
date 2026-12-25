import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import { afterEach, expect, it, vi } from 'vitest';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import * as fs from 'node:fs';
import { join } from 'node:path';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { parseConfig } from '../../src/config/config.js';
import { parse } from 'yaml';
import { renderInitialConfig, runInit } from '../../src/onboarding/init.js';
import { cliInput } from '../../src/cli/input.js';
import { probe } from '../../src/onboarding/process.js';
vi.mock('../../src/onboarding/process.js', () => ({ probe: vi.fn() }));
vi.mock('node:readline/promises', () => ({ createInterface: vi.fn() }));
vi.mock('node:fs', async original => ({ ...await original<typeof fs>() }));
import { createInterface } from 'node:readline/promises';

afterEach(() => vi.restoreAllMocks());

function fixture() {
  const directory = temporaryDirectory('init-');
  mkdirSync(join(directory.path, '.github/workflows'), { recursive: true });
  writeFileSync(join(directory.path, '.github/workflows/check.yml'), 'jobs:\n  check: {}\n  lint: { name: Lint }\n');
  vi.mocked(probe).mockImplementation((_command, args) => {
    if (args[0] === 'repo') return JSON.stringify({ nameWithOwner: 'team/project', defaultBranchRef: { name: 'trunk' }, primaryLanguage: { name: 'TypeScript' }, isInOrganization: true });
    if (args.includes('user')) return 'publisher';
    return JSON.stringify({ workflows: [{ path: '.github/workflows/check.yml' }] });
  });
  return directory;
}

it('renders the standard topology with detected facts and valid root-relative context', () => {
  const directory = fixture();
  try {
    writeFileSync(join(directory.path, 'README.md'), 'Target');
    const result = renderInitialConfig(directory.path);
    const config = parseConfig(parse(result.text), directory.path);
    expect(result.id).toBe('project');
    expect(result.text).toContain('default branch: trunk; source language: TypeScript');
    expect(result.text).toContain('# Configuration format version.\nversion: 1');
    expect(result.text).not.toContain('never the live i247 config');
    expect(result.text).not.toContain('Paths resolve relative to this template');
    expect(config.tasks.driver).toBe('native');
    expect(config.githubReadiness).toMatchObject({ repository: 'team/project', bodyWriter: 'publisher', requiredChecks: ['check', 'Lint'] });
    expect(config.scheduling?.threads).toEqual({});
    expect(Object.keys(config.scheduling?.schedules ?? {}).sort()).toEqual(['coordinator-tick', 'flow', 'supervisor-tick']);
    for (const role of ['supervisor', 'coordinator']) {
      expect(config.scheduling?.schedules?.[`${role}-tick`]).toMatchObject({
        backend: 't3', owner: role, audience: [role], timing: { kind: 'interval', intervalSeconds: 300 },
        contents: { kind: 'prompt', prompt: asymmetric.stringContaining(`one i247 ${role} pass for team/project`) },
      });
    }
    expect(config.scheduling?.schedules?.flow).toMatchObject({ backend: 'i247', contents: { kind: 'sensors' } });
    expect(config.deliveryAuthority).toBeUndefined();
    expect(config.roles.implementer.context).toBeUndefined();
    expect(config.topology).not.toHaveProperty('coordinator');
    expect(config.workflow!.entry!.roles).toEqual(['coordinator']);
    expect(config.topology.entrypoint).toBe('supervisor');
    expect(config.topology.actors.implementer).toEqual({ placement: 'delegate', parent: 'coordinator' });
    expect(parse(result.text)).toHaveProperty('topology.entrypoint', 'supervisor');
  } finally { directory.remove(); }
});

it('derives a valid project ID with absent readme/language and the first discovered workflow', () => {
  const directory = fixture();
  try {
    vi.mocked(probe).mockReturnValueOnce(JSON.stringify({ nameWithOwner: 'person/1.App', defaultBranchRef: { name: 'main' }, primaryLanguage: null, isInOrganization: false }));
    const result = renderInitialConfig(directory.path);
    expect(result.id).toBe('project-app');
    expect(parse(result.text)).toMatchObject({ context: {}, tasks: { driver: 'labels' } });
    expect(probe).toHaveBeenCalledWith('gh', expect.arrayContaining([expect.stringContaining('isInOrganization')]), directory.path);
  } finally { directory.remove(); }
});

it.each([0, 1, 2])('refuses unavailable repository facts at probe %s', index => {
  const directory = fixture();
  try {
    const original = vi.mocked(probe).getMockImplementation()!;
    let call = 0;
    vi.mocked(probe).mockImplementation((...args) => call++ === index ? undefined : original(...args));
    expect(() => renderInitialConfig(directory.path)).toThrow(/Cannot detect/);
  } finally { directory.remove(); }
});

it('uses explicit check defaults when CI still needs bootstrapping', () => {
  const directory = fixture();
  try {
    const original = vi.mocked(probe).getMockImplementation()!;
    for (const workflows of [[], [{ path: '.github/workflows/absent.yml' }]]) {
      vi.mocked(probe).mockImplementation((cmd, args, cwd) => args[1]?.includes('actions/workflows') ? JSON.stringify({ workflows }) : original(cmd, args, cwd));
      expect(parse(renderInitialConfig(directory.path).text)).toHaveProperty('githubReadiness.requiredChecks', expect.arrayContaining([expect.any(String)]));
    }
  } finally { directory.remove(); }
});

it('requires confirmation, writes exclusively with defaults, and refuses alternate locations or overwrites', async () => {
  const directory = fixture();
  const cwd = process.cwd();
  vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  try {
    process.chdir(directory.path);
    const output: string[] = [];
    await expect(runInit(cliInput(['init', '--config', '/elsewhere'], text => output.push(text)))).rejects.toThrow('only');
    await expect(runInit(cliInput(['init'], () => {}))).rejects.toThrow('terminal');
    expect(existsSync('i247.yaml')).toBe(false);
    await runInit(cliInput(['init', '--defaults'], text => output.push(text), true));
    expect(readFileSync('i247.yaml', 'utf8')).toContain('id: project');
    expect(output.join('')).toContain('i247 hello');
    await expect(runInit(cliInput(['init', '--defaults'], () => {}))).rejects.toThrow('overwrite');
  } finally { process.chdir(cwd); directory.remove(); }
});

it('prints drafts without prompting or writing in fresh and configured checkouts', async () => {
  const directory = fixture();
  const cwd = process.cwd();
  vi.mocked(probe).mockReturnValueOnce(JSON.stringify({
    nameWithOwner: 'team/project', defaultBranchRef: null, primaryLanguage: null,
  }));
  vi.mocked(createInterface).mockClear();
  try {
    process.chdir(directory.path);
    let output = await readDraft();
    expect(output).toContain('default branch: none observed');
    const draft: unknown = parse(output);
    expect(draft).toHaveProperty('scheduling.command', 'auto');
    expect(draft).not.toHaveProperty('delivery.queue.commitAuthorName');
    expect(draft).not.toHaveProperty('delivery.queue.commitAuthorEmail');
    const config = parseConfig(draft, directory.path);
    expect(config.roles).toHaveProperty('supervisor');
    expect(config.delivery.queue).toMatchObject({
      commitAuthorName: 'Project 24-7 factory', commitAuthorEmail: 'factory@i247.invalid',
    });
    expect(existsSync('i247.yaml')).toBe(false);
    const existing = Buffer.from('# Existing settings\r\nid: existing\r\n');
    writeFileSync('i247.yaml', existing);
    output = await readDraft();
    expect(output).toContain('# Generated for team/project; default branch: trunk; source language: TypeScript.');
    expect(readFileSync('i247.yaml')).toEqual(existing);
    await expect(runInit(cliInput(['init'], () => {}))).rejects.toThrow('Refusing to overwrite');
    expect(readFileSync('i247.yaml')).toEqual(existing);
    expect(createInterface).not.toHaveBeenCalled();
    verifiedOrcaCaller(directory.path);
    output = await readDraft();
    expect(output).toContain('Generated for the verified Orca ADE');
    const orcaDraft: unknown = parse(output);
    expect(orcaDraft).toMatchObject({ scheduling: { command: 'auto', schedules: { 'supervisor-tick': { backend: 'ade' } } } });
    expect(readFileSync('i247.yaml')).toEqual(existing);
    await expect(runInit(cliInput(['init', '--draft', '--defaults'], () => {}))).rejects.toThrow('either');
  } finally { process.chdir(cwd); directory.remove(); vi.unstubAllEnvs(); }
});

async function readDraft() {
  let output = '';
  await runInit(cliInput(['init', '--draft'], text => { output += text; }));
  return output;
}

function verifiedOrcaCaller(root: string) {
  const cli = join(root, 'orca-ide');
  writeFileSync(cli, '', { mode: 0o700 });
  vi.stubEnv('ORCA_CLI_COMMAND', cli);
  vi.stubEnv('ORCA_AGENT_SESSION_ID', 'chat');
  vi.stubEnv('ORCA_TERMINAL_HANDLE', undefined);
  vi.stubEnv('T3CODE_THREAD_ID', undefined);
  const repositoryProbe = vi.mocked(probe).getMockImplementation()!;
  vi.mocked(probe).mockImplementation((command, args, ...rest) => command === cli
    ? JSON.stringify({ ok: true, result: { runtime: { state: 'ready', reachable: true }, caller: { live: true, orcaSessionId: 'chat' } } })
    : repositoryProbe(command, args, ...rest));
}

it.each(['y', 'n'])('honors interactive answer %s and closes its reader', async answer => {
  const directory = fixture();
  const cwd = process.cwd();
  const tty = Object.getOwnPropertyDescriptor(process.stdin, 'isTTY');
  const close = vi.fn();
  vi.mocked(createInterface).mockReturnValue({ question: vi.fn().mockResolvedValue(answer), close } as unknown as ReturnType<typeof createInterface>);
  try {
    process.chdir(directory.path);
    Object.defineProperty(process.stdin, 'isTTY', { configurable: true, value: true });
    vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    await runInit(cliInput(['init'], () => {}));
    expect(existsSync('i247.yaml')).toBe(answer === 'y');
    expect(close).toHaveBeenCalledOnce();
  } finally {
    if (tty) Object.defineProperty(process.stdin, 'isTTY', tty);
    else Reflect.deleteProperty(process.stdin, 'isTTY');
    process.chdir(cwd); directory.remove();
  }
});

it('refuses to generate a schedule when the template has no planning actor', () => {
  const directory = fixture(), read = fs.readFileSync;
  vi.spyOn(fs, 'readFileSync').mockImplementation((path, options) => {
    const content = read(path, options);
    if (!(path instanceof URL) || !path.pathname.endsWith('/i247.bootstrap.yaml')) return content;
    return String(content).replace(/roles: \[ coordinator \]/, 'roles: []');
  });
  try {
    expect(() => renderInitialConfig(directory.path)).toThrow('Initial configuration requires one explicit workflow entry actor');
    expect(existsSync(join(directory.path, 'i247.yaml'))).toBe(false);
  } finally { directory.remove(); }
});
