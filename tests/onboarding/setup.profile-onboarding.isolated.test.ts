import { mockRepositoryEvidence } from '../fixtures/onboarding/startup-github.js';
import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import { caller, chatProfile, completeRun, discoveryPrompt, fixture, host, invoke, orca, recordDiscovery, session, startup, timerId, workspace } from '../fixtures/onboarding/startup-native.js';
import { expect, it, vi } from 'vitest';
import { existsSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseDocument } from 'yaml';
import { readT3ProviderUsage } from '../../src/ade/t3/provider-usage.js';
import { runCli } from '../../src/cli/cli.js';
import { probe } from '../../src/onboarding/process.js';
import { loadConfig } from '../../src/config/file.js';
import { coreStore } from '../../src/config/state/core-store.js';
import { recordProfileApproval, resolvedRoleProfiles } from '../../src/state/owner-profiles.js';
import { resumeOwnerStop } from '../../src/state/resume.js';
import { bootstrapFileMetadata } from '../../src/onboarding/bootstrap-transport.js';
import { writeT3Schedule } from '../../src/ade/t3/observe.js';
vi.mock('../../src/ade/orca/provider-usage.js', () => ({
  readOrcaProviderUsage: vi.fn(async () => ({ rateLimits: {} })),
}));

function saveTrialDraft(draft: string, backend: 't3' | 'orca') {
  const document = parseDocument(draft);
  document.setIn(['profiles', 'trial-supervisor'], backend === 'orca'
    ? { provider: 'kimi', model: 'kimi-code/k3', effort: 'low' }
    : { provider: 'trial-signed-out', model: 'configured', effort: 'low' });
  document.setIn(['profiles', 'trial-coordinator'], { provider: 'codex', model: 'configured', effort: 'low' });
  document.setIn(['roles', 'supervisor', 'profile'], 'trial-supervisor');
  document.setIn(['roles', 'coordinator', 'profile'], 'trial-coordinator');
  document.setIn(['roles', 'implementer', 'profile'], 'trial-coordinator');
  document.setIn(['githubReadiness', 'testFixture'], true);
  if (backend === 'orca') {
    document.setIn(['scheduling', 'schedules', 'coordinator-tick', 'enabled'], false);
  }
  writeFileSync(fixture.path, String(document));
}

async function checkDraftBindings(backend: 't3' | 'orca') {
  const previousExit = process.exitCode;
  try {
    mockRepositoryEvidence();
    if (backend === 't3') {
      const inventory = await readT3ProviderUsage(undefined, undefined);
      vi.mocked(readT3ProviderUsage).mockResolvedValue({ ...inventory, providers: [
        ...inventory.providers,
        { ...inventory.providers[0], instanceId: 'trial-signed-out', auth: { status: 'unauthenticated' } },
      ] });
    }
    const bindings = JSON.parse(await invoke(['config', 'check', '--bindings', '--ade', backend])) as unknown;
    expect(process.exitCode).toBe(backend === 't3' ? 2 : 3);
    expect(bindings).toMatchObject({ valid: false, bindings: asymmetric.arrayContaining([
      asymmetric.objectContaining({ kind: 'branch', status: 'confirmed', resolvedBranch: 'main' }),
      asymmetric.objectContaining({ kind: 'profile', path: 'roles.supervisor.profile', status: backend === 't3' ? 'incompatible' : 'unknown' }),
    ]) });
    if (backend === 't3') {
      expect(bindings).toHaveProperty('bindings', asymmetric.arrayContaining([
        asymmetric.objectContaining({ path: 'roles.coordinator.profile', kind: 'profile', status: 'confirmed' }),
        asymmetric.objectContaining({ path: 'roles.supervisor.profile', kind: 'profile', reason: 'account_signed_out' }),
      ]));
    }
  } finally {
    process.exitCode = previousExit;
  }
}

async function inspectOrcaDraft(installation: string, peer: { sessionId: string }) {
  const initial = await startup('--ade', 'orca');
  const create = initial.orcaPlan!.roles[0].next!;
  expect(create).toContain('create the disabled workspace timer');
  expect(create).toContain("'--provider' 'kimi'");
  host.timers = [{ id: timerId, name: `i247:${installation}:supervisor` }];
  host.readback.agentId = 'kimi';
  host.chatRead = { ...host.chatRead, places: [{ kind: 'chat', hostId: 'local', worktreeId: workspace, agent: 'kimi' }] };
  recordDiscovery(discoveryPrompt(create));
  host.runs = [completeRun('manual')];
  host.liveOptions.set(session, { current: { model: 'kimi-code/k3', effort: 'low', confirmed: ['model'] } });

  const plan = await startup('--ade', 'orca');
  expect(plan).toMatchObject({ step: 'orca-startup', orcaPlan: { roles: [
    { role: 'supervisor', binding: false, automationId: timerId, session: { sessionId: session },
      next: asymmetric.stringContaining('Keep automation') },
    { role: 'coordinator', binding: true, action: 'reuse', session: peer },
  ] } });
  expect(await startup('--ade', 'orca')).toEqual(plan);
  expect(host.readback.enabled).toBe(false);
}

async function planAfterBindings(backend: 't3' | 'orca') {
  const config = loadConfig(fixture.path);
  const store = coreStore(config);
  expect(store.read()).toBeUndefined();
  await expect(startup('--ade', backend)).resolves.toMatchObject({ step: 'state' });
  store.initialize();
  resumeOwnerStop(config, 'owner-resume:target', 'Controlled owner resumes isolated trial');
  await expect(startup('--ade', backend)).resolves.toMatchObject({ step: 'owner-profiles' });
  recordProfileApproval(config, JSON.stringify(resolvedRoleProfiles(config)), 'Controlled owner approves draft');
  const approved = store.read();

  if (backend === 'orca') {
    host.orcaAgents = { truncated: false, agents: [{ orcaSessionId: 'fresh-coordinator', kind: 'chat' }] };
    host.otherChats.set('fresh-coordinator', {
      kind: 'chat', orcaSessionId: 'fresh-coordinator',
      places: [{ kind: 'chat', hostId: 'local', worktreeId: workspace, agent: 'codex' }],
    });
    chatProfile({ model: 'configured', effort: 'low' }, 'fresh-coordinator');
    const placement = { kind: 'standalone', role: 'coordinator',
      session: { backend: 'orca', sessionId: 'fresh-coordinator', surface: 'chat' } };
    await invoke(['state', 'bind', '--role', 'coordinator', '--session', 'fresh-coordinator',
      '--key', 'coordinator', '--value', 'fresh-coordinator', '--text', 'Controlled owner-approved chat receipt',
      '--placement', JSON.stringify(placement)]);
    await inspectOrcaDraft(approved!.installation.id, placement.session);
    expect(Object.keys(store.read()!.bindings)).toEqual(['coordinator']);
  } else {
    const plan = await startup('--ade', 't3');
    expect(plan).toMatchObject({ step: 'standalone-profile',
      checked: asymmetric.stringContaining('Sign in to T3 instance trial-signed-out'),
      next: `i247 startup --config '${fixture.path}' --ade t3`,
    });
    expect(plan.hostAction).toBeUndefined();
    const launches = JSON.parse(await invoke(['briefing', '--role', 'coordinator', '--section', 'launch'])) as unknown;
    expect(launches).toEqual(asymmetric.arrayContaining([asymmetric.objectContaining({
      role: 'implementer', parent: 'coordinator', target: {
        providerInstanceId: 'codex', model: 'configured', options: { reasoningEffort: 'low' },
      },
    })]));
    expect(store.read()).toEqual(approved);
  }
  expect(store.read()?.schedules).toBeUndefined();
  expect(writeT3Schedule).not.toHaveBeenCalled();
  expect(vi.mocked(probe).mock.calls.filter(([tool, args]) => tool === orca && args[0] === 'automations'
    && ['create', 'edit', 'enable'].includes(args[1]) && !args.includes('--help'))).toEqual([]);
}

it.each(['t3', 'orca'] as const)('continues from hello through a partial %s draft to a safe startup plan', async backend => {
  caller(backend);
  renameSync(fixture.path, join(fixture.root, 'existing.yaml'));
  const originalProbe = vi.mocked(probe).getMockImplementation()!;
  vi.mocked(probe).mockImplementation((command, args, ...rest) => {
    if (command === 'git' && args.includes('--show-toplevel')) return fixture.root;
    if (command === 'gh' && args[0] === 'repo') return JSON.stringify({
      nameWithOwner: 'team/target', defaultBranchRef: { name: 'main' }, primaryLanguage: null, isInOrganization: false,
    });
    if (command === 'gh' && args[1] === 'user') return 'publisher';
    if (command === 'gh' && args[1]?.endsWith('/actions/workflows')) return JSON.stringify({ workflows: [] });
    return originalProbe(command, args, ...rest);
  });
  expect(JSON.parse(await invoke(['hello']))).toMatchObject({
    route: 'setup', next: `i247 setup --config '${fixture.path}'`,
  });
  expect(JSON.parse(await invoke(['setup']))).toMatchObject({
    next: `cd '${fixture.root}' && i247 init --draft`,
  });
  const cwd = process.cwd();
  try {
    process.chdir(fixture.root);
    let output = '';
    await runCli(['init', '--draft', '--format', 'json'], text => { output += text; });
    expect(existsSync(fixture.path)).toBe(false);
    const draft = JSON.parse(output) as { draft: string; ownerProfileApproval: string };
    expect(draft.ownerProfileApproval).toBe('pending');
    expect(draft.draft).toContain(backend === 'orca' ? 'backend: ade' : 'backend: t3');
    saveTrialDraft(draft.draft, backend);
    expect(await invoke(['config', 'check'], 'text')).toContain('Config valid');
    await checkDraftBindings(backend);
    expect(await invoke(['setup'], 'text')).toContain('Continue reviewing repository, CI, identity, profiles and routes independently');
    const diagnostics = await invoke(['diagnostics'], 'text');
    expect(diagnostics).toContain('installation state');
    if (backend === 't3') {
      expect(bootstrapFileMetadata).toHaveBeenCalledWith('repos/team/target/contents/Makefile?ref=main', fixture.root);
    }
    await planAfterBindings(backend);
  } finally {
    process.chdir(cwd);
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  }
});
