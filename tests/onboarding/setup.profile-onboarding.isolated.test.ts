import { mockRepositoryEvidence } from '../fixtures/onboarding/startup-github.js';
import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import { caller, fixture, invoke } from '../fixtures/onboarding/startup-native.js';
import { expect, it, vi } from 'vitest';
import { existsSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseDocument } from 'yaml';
import { readT3ProviderUsage } from '../../src/ade/t3/provider-usage.js';
import { runCli } from '../../src/cli/cli.js';
import { probe } from '../../src/onboarding/process.js';
vi.mock('../../src/ade/orca/provider-usage.js', () => ({
  readOrcaProviderUsage: vi.fn(async () => ({ rateLimits: {} })),
}));

function saveTrialDraft(draft: string) {
  const document = parseDocument(draft);
  document.setIn(['profiles', 'trial-supervisor'], { provider: 'trial-signed-out', model: 'configured', effort: 'low' });
  document.setIn(['profiles', 'trial-coordinator'], { provider: 'codex', model: 'configured', effort: 'low' });
  document.setIn(['roles', 'supervisor', 'profile'], 'trial-supervisor');
  document.setIn(['roles', 'coordinator', 'profile'], 'trial-coordinator');
  writeFileSync(fixture.path, String(document));
}

async function checkDraftBindings(backend: 't3' | 'orca') {
  const previousExit = process.exitCode;
  try {
    mockRepositoryEvidence();
    if (backend === 't3') {
      const inventory = await readT3ProviderUsage(undefined, undefined);
      vi.mocked(readT3ProviderUsage).mockResolvedValueOnce({ ...inventory, providers: [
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

it.each(['t3', 'orca'] as const)('follows hello and setup to a read-only %s draft', async backend => {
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
    saveTrialDraft(draft.draft);
    expect(await invoke(['config', 'check'], 'text')).toContain('Config valid');
    await checkDraftBindings(backend);
  } finally {
    process.chdir(cwd);
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  }
});
