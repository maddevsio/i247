import { startupInputs } from '../../src/bootstrap/project.js';
import { workflowSequence } from '../../src/bootstrap/workflow-guidance.js';
import { afterEach, expect, it, vi } from 'vitest';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { parseConfig } from '../../src/config/config.js';
import { applyOperational } from '../../src/config/operational-values.js';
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
    const effective = applyOperational(config, config.id, { 'ci.runners': 2 });
    expect(effective.ci.runners).toBe(2);
    expect(effective.workflow).toEqual(config.workflow);
  } finally { directory.remove(); }
});

it('derives a valid project ID with absent readme/language and the first discovered workflow', () => {
  const directory = fixture();
  try {
    vi.mocked(probe).mockReturnValueOnce(JSON.stringify({ nameWithOwner: 'team/1.App', defaultBranchRef: { name: 'main' }, primaryLanguage: null, isInOrganization: true }));
    const result = renderInitialConfig(directory.path, workflow);
    expect(result.id).toBe('project-app');
    expect(parse(result.text)).toMatchObject({ context: {}, tasks: { driver: 'native' } });
    expect(probe).toHaveBeenCalledWith('gh', expect.arrayContaining([expect.stringContaining('isInOrganization')]), directory.path);
  } finally { directory.remove(); }
});

it('generates labels management for a personal repository', () => {
  vi.mocked(probe).mockReturnValueOnce(JSON.stringify({ nameWithOwner: 'person/project', defaultBranchRef: { name: 'main' }, primaryLanguage: null, isInOrganization: false }));
  const generated = renderInitialConfig(process.cwd(), workflow);
  const config = parseConfig(parse(generated.text));
  expect(config.tasks.driver).toBe('labels');
  expect(config.githubReadiness?.issueStateLabels?.['in-progress']?.name).toBeTruthy();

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
  ['legacy duration spelling', /ci.waitInitialMs: Unit-suffixed duration field/, (config: ReturnType<typeof parseDocument>) => {
    config.setIn(['ci', 'waitInitialMs'], 15_000);
  }],
  ['legacy topology', /topology: Declarative management provides the role routes/, (config: ReturnType<typeof parseDocument>) => {
    config.set('topology', { entrypoint: 'supervisor' });
  }],
  ['missing routing mode', /topology: Execution topology is missing/, (config: ReturnType<typeof parseDocument>) => {
    for (const key of ['workflow', 'ci', 'tasks', 'policy', 'verification', 'delivery', 'githubReadiness']) config.delete(key);
  }],
  ['mixed scheduler modes', /scheduling: External schedules and declarative management use separate execution modes/, (config: ReturnType<typeof parseDocument>) => {
    config.set('scheduling', { command: ['t3'], schedules: {} });
  }],
  ['missing launcher', /t3.management: Missing workflow launch settings/, (config: ReturnType<typeof parseDocument>) => {
    config.delete('t3');
  }],
  ['legacy schedules', /t3.management.periodicRoles: Legacy management timing/, (config: ReturnType<typeof parseDocument>) => {
    config.setIn(['t3', 'management', 'periodicRoles'], { supervisor: { interval: '5m' } });
  }],
  ['legacy role cadence', /roles.supervisor.observationIntervalMs: Unit-suffixed legacy cadence/, (config: ReturnType<typeof parseDocument>) => {
    config.setIn(['roles', 'supervisor', 'observationIntervalMs'], 60_000);
  }],
  ['assignment binding', /workflow.entry.roles: Assignment requires one role/, (config: ReturnType<typeof parseDocument>) => {
    config.deleteIn(['workflow', 'entry']);
  }],
  ['unsupported per-task route', /entry.startsWith: Per-task routes are unsupported/, (config: ReturnType<typeof parseDocument>) => {
    config.setIn(['workflow', 'entry', 'startsWith'], { docs: 'implementation' });
  }],
  ['unknown schedule role', /schedules.supervision.run: Unknown role/, (config: ReturnType<typeof parseDocument>) => {
    config.setIn(['workflow', 'management', 'schedules', 'supervision', 'run'], 'missing');
  }],
  ['unknown blocker recipient', /escalations.taskBlocked: Unknown role/, (config: ReturnType<typeof parseDocument>) => {
    config.setIn(['workflow', 'management', 'escalations', 'taskBlocked'], 'missing');
  }],
  ['entrypoint permission', /management.entrypoint: Management entrypoint lacks supervision.read/, (config: ReturnType<typeof parseDocument>) => {
    config.setIn(['workflow', 'management', 'entrypoint'], 'reviewer');
  }],
  ['unscheduled report recipient', /schedules.audit.reportTo: Recipient has no managed thread/, (config: ReturnType<typeof parseDocument>) => {
    config.setIn(['workflow', 'management', 'schedules', 'audit'], { every: '1d', run: 'reviewer', session: 'separate', reportTo: 'reviewer' });
  }],
  ['managed report', /schedules.supervision.reportTo: Managed passes already report/, (config: ReturnType<typeof parseDocument>) => {
    config.setIn(['workflow', 'management', 'schedules', 'supervision', 'reportTo'], 'coordinator');
  }],
  ['missing repository', /githubReadiness.repository: Missing task repository/, (config: ReturnType<typeof parseDocument>) => {
    config.delete('githubReadiness');
    config.setIn(['workflow', 'stages'], { done: { terminal: true } });
    config.setIn(['workflow', 'initial'], 'done');
  }],
  ['terminal outgoing edge', /stages.done.transitions: Terminal stages cannot transition/, (config: ReturnType<typeof parseDocument>) => {
    config.setIn(['workflow', 'stages', 'done', 'transitions'], [{ when: 'restart', to: 'implementation' }]);
  }],
  ['wrong terminal edge', /stages.delivery.transitions.*Terminal stages require verified delivery/, (config: ReturnType<typeof parseDocument>) => {
    config.setIn(['workflow', 'stages', 'delivery', 'transitions', 0, 'when'], 'base-ci-refresh-required');
  }],
  ['wrong initial operation', /workflow.initial: Initial stage must record implementation evidence/, (config: ReturnType<typeof parseDocument>) => {
    config.setIn(['workflow', 'initial'], 'ci');
  }],
  ['implementation permission', /implementation.owner.roles: Implementation needs one authorized role/, (config: ReturnType<typeof parseDocument>) => {
    config.setIn(['workflow', 'stages', 'implementation', 'owner', 'roles'], ['coordinator']);
  }],
  ['ambiguous implementation operation', /stages.duplicate: Ambiguous implementation operation/, (config: ReturnType<typeof parseDocument>) => {
    config.setIn(['workflow', 'stages', 'duplicate'], config.getIn(['workflow', 'stages', 'implementation']));
    config.setIn(['workflow', 'stages', 'review', 'transitions', 1, 'to'], 'duplicate');
  }],
  ['successful cycle', /transitions: Successful route cycles without verified delivery/, (config: ReturnType<typeof parseDocument>) => {
    config.setIn(['workflow', 'stages', 'review', 'transitions', 0, 'to'], 'ci');
    config.setIn(['workflow', 'stages', 'review', 'transitions', 1, 'to'], 'acceptance');
  }],
  ['unrepresentable duration', /ci.waitInitial: Invalid duration/, (config: ReturnType<typeof parseDocument>) => {
    config.setIn(['ci', 'waitInitial'], '100000000000000000000d');
  }],
  ['unsupported decision operation', /stages.review.owner.decision: Unsupported decision operation/, (config: ReturnType<typeof parseDocument>) => {
    const policy: unknown = config.getIn(['githubReadiness', 'decisions', 'review']);
    config.deleteIn(['githubReadiness', 'decisions', 'review']);
    config.setIn(['githubReadiness', 'decisions', 'audit'], policy);
    config.setIn(['workflow', 'stages', 'review', 'owner', 'decision'], 'audit');
  }],
  ['missing transition', /stages.ci.transitions: Missing transition for candidate-changes-required/, (config: ReturnType<typeof parseDocument>) => {
    config.deleteIn(['workflow', 'stages', 'ci', 'transitions', 1]);
  }],
  ['decision permission', /decisions.review.roles: Decision needs one authorized agent role/, (config: ReturnType<typeof parseDocument>) => {
    config.setIn(['roles', 'reviewer', 'permissions'], []);
  }],
  ['decision kind', /decisions.review.kind: Decision stage needs an agent/, (config: ReturnType<typeof parseDocument>) => {
    config.setIn(['githubReadiness', 'decisions', 'review', 'kind'], 'human');
  }],
  ['wrong decision criterion', /stages.review.criteria: Decision stage criteria must match its policy/, (config: ReturnType<typeof parseDocument>) => {
    config.setIn(['workflow', 'stages', 'review', 'criteria'], ['TASK-ACCEPTANCE']);
  }],
  ['missing required CI contract', /stages.ci.criteria: CI needs exact-head check evidence/, (config: ReturnType<typeof parseDocument>) => {
    config.deleteIn(['githubReadiness', 'ciSource']);
  }],
  ['executable owner', /stages.implementation.owner: Set roles, decision or check/, (config: ReturnType<typeof parseDocument>) => {
    config.deleteIn(['workflow', 'stages', 'implementation', 'owner']);
  }],
  ['empty executable owner', /stages.implementation.owner.roles: Name at least one configured role/, (config: ReturnType<typeof parseDocument>) => {
    config.setIn(['workflow', 'stages', 'implementation', 'owner', 'roles'], []);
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

it('briefs optional schedules, a separate recipient and the named CI gate', () => {
  const directory = fixture();
  try {
    const yaml = parseDocument(renderInitialConfig(directory.path, workflow).text);
    yaml.deleteIn(['workflow', 'management', 'schedules']);
    yaml.setIn(['workflow', 'management', 'escalations', 'taskBlocked'], 'reviewer');
    yaml.deleteIn(['ci', 'waitMax']);
    yaml.setIn(['githubReadiness', 'taskDefaults', 'outcomes', 2, 'requiredForDelivery'], false);
    const read = () => {
      const config = parseConfig(yaml.toJS(), directory.path);
      return workflowSequence(startupInputs(config, 'coordinator', config.id));
    };
    expect(read()).toContain('Task blockers go to reviewer. Schedules none');
    expect(read()).toContain('ci (required-ci)');
    yaml.setIn(['workflow', 'management', 'schedules', 'audit'], {
      every: '1d', run: 'reviewer', session: 'separate', reportTo: 'supervisor',
    });
    expect(read()).toContain('audit runs reviewer every 1d in a separate session, reports to supervisor');
    yaml.deleteIn(['workflow', 'stages', 'delivery', 'requires', 2]);
    expect(read).toThrow('Missing preceding evidence: TASK-REVIEW');
  } finally { directory.remove(); }
});
