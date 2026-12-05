import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import { expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseDocument } from 'yaml';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { cliInput } from '../../src/cli/cli-input.js';
import { runCli } from '../../src/cli/cli.js';
import { readTrackedConfig } from '../../src/config/tracked-config.js';
import { observedWorkflowStage, readWorkflow } from '../../src/config/workflow.js';
import { probe } from '../../src/onboarding/process.js';
import { renderInitialConfig } from '../../src/onboarding/init.js';
vi.mock('../../src/onboarding/process.js', async original => ({ ...await original<typeof import('../../src/onboarding/process.js')>(), probe: vi.fn() }));
vi.mock('../../src/github/github-process.js', () => ({ githubExec: vi.fn(() => { throw new Error('Unexpected GitHub access'); }) }));

it('initializes an unrelated checkout with its own README and gets a local first briefing action', async () => {
  const directory = temporaryDirectory('consumer-init-');
  const cwd = process.cwd();
  checkBootstrap(readTrackedConfig('i247.bootstrap.yaml'));
  vi.mocked(probe).mockImplementation((_command, args) => {
    if (args[0] === 'repo') return JSON.stringify({ nameWithOwner: 'outside/notetaker', defaultBranchRef: { name: 'trunk' }, primaryLanguage: null });
    if (args.includes('user')) return 'publisher';
    return JSON.stringify({ workflows: [] });
  });
  try {
    writeFileSync(join(directory.path, 'README.md'), '# My unrelated product\n');
    process.chdir(directory.path);
    const output: string[] = [];
    await runCli(['init', '--defaults'], text => output.push(text));
    checkBootstrap(readTrackedConfig('i247.yaml'));
    expect(readFileSync('README.md', 'utf8')).toBe('# My unrelated product\n');
    await runCli(['config', 'check', '--default-config', '/unused/launcher-fallback.yaml'], text => output.push(text));
    expect(output.join('')).toContain('Config valid:');
    for (const role of ['supervisor', 'coordinator', 'implementer']) {
      let briefing = '';
      await runCli(['briefing', '--default-config', '/unused/launcher-fallback.yaml', '--role', role], text => { briefing += text; });
      expect(briefing).toContain(`briefing: ${role} · notetaker`);
      expect(briefing).toMatch(/next: i247 /);
      expect(briefing).not.toContain('docs/worker-protocol.md');
    }
    let action = '';
    await runCli(['briefing', '--default-config', '/unused/launcher-fallback.yaml', '--role', 'supervisor', '--section', 'nextCommand'], text => { action += text; });
    expect(JSON.parse(action)).toBe("i247 diagnostics");
    expect(cliInput(['diagnostics'], () => {}, true).command).toBe('diagnostics');
    console.info('consumer proof: own README preserved; init writes one root config; offline check valid; three role briefings return first action');
  } finally { process.chdir(cwd); directory.remove(); }
});

it('validates a conditional CI proposal with the policy-required aggregate', async () => {
  const directory = temporaryDirectory('conditional-ci-');
  const cwd = process.cwd();
  const readme = '# Target\nRun make check. Require ci-ok on trunk.\n';
  vi.mocked(probe)
    .mockReturnValueOnce(JSON.stringify({ nameWithOwner: 'example/target', defaultBranchRef: { name: 'trunk' }, primaryLanguage: null, isInOrganization: false }))
    .mockReturnValueOnce('publisher')
    .mockReturnValueOnce(JSON.stringify({ workflows: [{ path: '.github/workflows/ci.yml' }] }));
  try {
    process.chdir(directory.path);
    writeFileSync('README.md', readme);
    mkdirSync('.github/workflows', { recursive: true });
    writeFileSync('.github/workflows/ci.yml', `jobs:
  changes: {}
  backend:
    if: needs.changes.outputs.backend == 'true'
  frontend:
    if: needs.changes.outputs.frontend == 'true'
  ci-ok:
    if: always()
    needs: [changes, backend, frontend]
`);
    let guidance = '';
    await runCli(['hello'], text => { guidance += text; });
    expect(guidance).toContain('verify that it fails when a selected required job fails');
    expect(existsSync('i247.yaml')).toBe(false);
    const draft = renderInitialConfig(directory.path);
    expect(draft.text).toContain('default branch: trunk');
    expect(draft.text).toMatch(/requiredChecks:\n\s+- changes\n\s+- backend\n\s+- frontend\n\s+- ci-ok/);
    const proposal = parseDocument(draft.text);
    proposal.setIn(['githubReadiness', 'requiredChecks'], ['ci-ok']);
    proposal.setIn(['githubReadiness', 'ciSource', 'requiredJobs'], ['ci-ok']);
    writeFileSync('i247.yaml', String(proposal));
    let verification = '';
    await runCli(['config', 'check', '--config', join(directory.path, 'i247.yaml')], text => { verification += text; });
    expect(verification).toContain('Config valid:');
    expect(readTrackedConfig('i247.yaml').githubReadiness?.ciSource?.requiredJobs).toEqual(['ci-ok']);
    expect(readFileSync('README.md', 'utf8')).toBe(readme);
  } finally { process.chdir(cwd); directory.remove(); }
});

function checkBootstrap(config: ReturnType<typeof readTrackedConfig>) {
  const model = readWorkflow(config, config);
  expect(Object.keys(config.roles)).toEqual(['supervisor', 'coordinator', 'implementer', 'reviewer']);
  expect(Object.keys(config.topology.actors)).toEqual(Object.keys(config.roles));
  expect(Object.keys(config.profiles)).toEqual(['supervisor', 'coordinator', 'default', 'decision', 'gpt-6-1-sol-high']);
  expect(config.roles.implementer).toMatchObject({ profile: 'default', candidates: ['gpt-6-1-sol-high'] });
  expect(config.githubReadiness?.decisions).toEqual({ review: asymmetric.objectContaining({ carryOverOnBaseMerge: false }) });
  expect(config.delivery.freshness).toBe('merge-result');
  expect(model?.stages.delivery.requires.map(row => row.id)).toEqual(['TASK-IMPL', 'TASK-CHECK', 'TASK-REVIEW']);
  expect(model?.stages).not.toHaveProperty('acceptance');
  const stage = (...passed: string[]) => observedWorkflowStage(model, row => passed.includes(row.id));
  expect(stage('TASK-IMPL')).toBe('review');
  expect(stage('TASK-IMPL', 'TASK-REVIEW')).toBe('ci');
  expect(stage('TASK-IMPL', 'TASK-CHECK')).toBe('review');
  expect(stage('TASK-IMPL', 'TASK-CHECK', 'TASK-REVIEW')).toBe('delivery');
}
