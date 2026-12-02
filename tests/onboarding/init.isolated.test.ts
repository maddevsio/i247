import { afterEach, expect, it, vi } from 'vitest';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { parseConfig } from '../../src/config/config.js';
import { parse, parseDocument } from 'yaml';
import { renderInitialConfig, runInit } from '../../src/onboarding/init.js';
import { cliInput } from '../../src/cli/input.js';
import { probe } from '../../src/onboarding/process.js';
vi.mock('../../src/onboarding/process.js', () => ({ probe: vi.fn() }));
vi.mock('node:readline/promises', () => ({ createInterface: vi.fn() }));
import { createInterface } from 'node:readline/promises';

const workflow = { project: 'example-project', environmentId: 'example-environment' };
const initArgs = ['init', '--t3-project', workflow.project, '--t3-environment', workflow.environmentId];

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

it('renders the declarative route with detected facts and valid root-relative context', () => {
  const directory = fixture();
  try {
    writeFileSync(join(directory.path, 'README.md'), 'Target');
    const result = renderInitialConfig(directory.path, workflow);
    const config = parseConfig(parse(result.text), directory.path);
    expect(result.id).toBe('project');
    expect(result.text).toContain('default branch: trunk; source language: TypeScript');
    expect(result.text).toContain('# Configuration format version.\nversion: 1');
    expect(result.text).not.toContain('never the live i247 config');
    expect(result.text).not.toContain('Paths resolve relative to this template');
    expect(config.tasks.driver).toBe('native');
    expect(config.githubReadiness).toMatchObject({ repository: 'team/project', bodyWriter: 'publisher', requiredChecks: ['check', 'Lint'] });
    expect(config.scheduling).toBeUndefined();
    expect(config.t3).toEqual({ environmentId: workflow.environmentId, management: {
      ref: 'i247-management', params: { project: workflow.project },
    } });
    expect(config.deliveryAuthority).toBeUndefined();
    expect(config.roles.implementer.context).toBeUndefined();
    expect(config.topology).not.toHaveProperty('coordinator');
    expect(config.workflow?.management?.entrypoint).toBe('supervisor');
    expect(config.topology.entrypoint).toBe('supervisor');
    expect(config.topology.actors.implementer).toEqual({ placement: 'delegate', parent: 'coordinator' });
    expect(parse(result.text)).not.toHaveProperty('topology');
    expect(parse(result.text)).toHaveProperty('workflow.stages.ci.owner.check', 'required-ci');
  } finally { directory.remove(); }
});

it('derives a valid project ID with absent readme/language and the first discovered workflow', () => {
  const directory = fixture();
  try {
    vi.mocked(probe).mockReturnValueOnce(JSON.stringify({ nameWithOwner: 'person/1.App', defaultBranchRef: { name: 'main' }, primaryLanguage: null, isInOrganization: false }));
    const result = renderInitialConfig(directory.path, workflow);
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
    expect(() => renderInitialConfig(directory.path, workflow)).toThrow(/Cannot detect/);
  } finally { directory.remove(); }
});

it('uses explicit check defaults when CI still needs bootstrapping', () => {
  const directory = fixture();
  try {
    const original = vi.mocked(probe).getMockImplementation()!;
    for (const workflows of [[], [{ path: '.github/workflows/absent.yml' }]]) {
      vi.mocked(probe).mockImplementation((cmd, args, cwd) => args[1]?.includes('actions/workflows') ? JSON.stringify({ workflows }) : original(cmd, args, cwd));
      expect(parse(renderInitialConfig(directory.path, workflow).text)).toHaveProperty('githubReadiness.requiredChecks', expect.arrayContaining([expect.any(String)]));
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
    await expect(runInit(cliInput(initArgs, () => {}))).rejects.toThrow('terminal');
    expect(existsSync('i247.yaml')).toBe(false);
    await runInit(cliInput([...initArgs, '--defaults'], text => output.push(text), true));
    expect(readFileSync('i247.yaml', 'utf8')).toContain('id: project');
    expect(output.join('')).toContain('i247 hello');
    await expect(runInit(cliInput([...initArgs, '--defaults'], () => {}))).rejects.toThrow('overwrite');
  } finally { process.chdir(cwd); directory.remove(); }
});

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
    await runInit(cliInput(initArgs, () => {}));
    expect(existsSync('i247.yaml')).toBe(answer === 'y');
    expect(close).toHaveBeenCalledOnce();
  } finally {
    if (tty) Object.defineProperty(process.stdin, 'isTTY', tty);
    else Reflect.deleteProperty(process.stdin, 'isTTY');
    process.chdir(cwd); directory.remove();
  }
});

it('initializes a clean T3 workflow configuration from explicit project and environment selectors', async () => {
  const directory = fixture();
  const cwd = process.cwd();
  try {
    process.chdir(directory.path);
    const options = ['init', '--defaults', '--t3-project', 'pilot-project'];
    const output = () => {};
    await expect(runInit(cliInput(['init', '--defaults'], output, true))).rejects.toThrow('requires both');
    await expect(runInit(cliInput(options, output, true))).rejects.toThrow('requires both');
    expect(existsSync('i247.yaml')).toBe(false);

    await runInit(cliInput([...options, '--t3-environment', 'pilot-environment'], output, true));
    const config = parseConfig(parse(readFileSync('i247.yaml', 'utf8')), directory.path);
    expect(config.workflow?.management?.entrypoint).toBe('supervisor');
    expect(config.scheduling).toBeUndefined();
    expect(config.t3).toMatchObject({
      environmentId: 'pilot-environment',
      management: { ref: 'i247-management', params: { project: 'pilot-project' } },
    });
  } finally { process.chdir(cwd); directory.remove(); }
});

it.each([
  ['duration', /ci.waitInitial: Invalid duration/, (config: ReturnType<typeof parseDocument>) => {
    config.setIn(['ci', 'waitInitial'], '30min');
  }],
  ['role', /workflow.management.entrypoint: Unknown management role/, (config: ReturnType<typeof parseDocument>) => {
    config.setIn(['workflow', 'management', 'entrypoint'], 'missing');
  }],
  ['outcome', /workflow.stages.review.transitions\[1\].when: Unsupported or duplicate outcome/, (config: ReturnType<typeof parseDocument>) => {
    config.setIn(['workflow', 'stages', 'review', 'transitions', 1, 'when'], 'review-approved');
  }],
  ['delivery prerequisite', /workflow.stages.delivery.requires: Missing preceding evidence: TASK-ACCEPTANCE/, (config: ReturnType<typeof parseDocument>) => {
    config.setIn(['workflow', 'stages', 'review', 'transitions', 0, 'to'], 'delivery');
    config.setIn(['workflow', 'stages', 'review', 'transitions', 1, 'to'], 'acceptance');
  }],
] as const)('refuses an invalid %s in the generated route', (_name, diagnostic, edit) => {
  const directory = fixture();
  try {
    const config = parseDocument(renderInitialConfig(directory.path, workflow).text);
    edit(config);
    expect(() => parseConfig(config.toJS(), directory.path)).toThrow(diagnostic);
  } finally { directory.remove(); }
});
