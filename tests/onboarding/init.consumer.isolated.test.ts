import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import { expect, it, vi } from 'vitest';
import { writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { cliInput } from '../../src/cli/input.js';
import { runCli } from '../../src/cli/cli.js';
import { readTrackedConfig } from '../../src/config/tracked-config.js';
import { probe } from '../../src/onboarding/process.js';
vi.mock('../../src/onboarding/process.js', async original => ({ ...await original<typeof import('../../src/onboarding/process.js')>(), probe: vi.fn() }));
vi.mock('../../src/github/process.js', () => ({ githubExec: vi.fn(() => { throw new Error('Unexpected GitHub access'); }) }));

it('initializes an unrelated checkout with its own README and gets a local first briefing action', async () => {
  const directory = temporaryDirectory('consumer-init-');
  const cwd = process.cwd();
  const bootstrap = readTrackedConfig('i247.bootstrap.yaml');
  checkBootstrap(bootstrap);
  vi.mocked(probe).mockImplementation((_command, args) => {
    if (args[0] === 'repo') return JSON.stringify({ nameWithOwner: 'outside/notetaker', defaultBranchRef: { name: 'trunk' }, primaryLanguage: null });
    if (args.includes('user')) return 'publisher';
    return JSON.stringify({ workflows: [] });
  });
  try {
    writeFileSync(join(directory.path, 'README.md'), '# My unrelated product\n');
    process.chdir(directory.path);
    const output: string[] = [];
    await runCli(['init', '--defaults', '--t3-project', 'consumer-project', '--t3-environment', 'consumer-environment'], text => output.push(text));
    const initialized = readTrackedConfig('i247.yaml');
    checkBootstrap(initialized);
    expect(initialized.workflow?.management?.schedules).toEqual(bootstrap.workflow?.management?.schedules);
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

function checkBootstrap(config: ReturnType<typeof readTrackedConfig>) {
  expect(Object.keys(config.roles)).toEqual(['supervisor', 'coordinator', 'implementer', 'reviewer', 'product-acceptance']);
  expect(Object.keys(config.topology.actors)).toEqual(Object.keys(config.roles));
  expect(Object.keys(config.profiles)).toEqual(['supervisor', 'coordinator', 'default', 'decision', 'gpt-6-1-sol-high']);
  expect(config.roles.implementer).toMatchObject({ profile: 'default', candidates: ['gpt-6-1-sol-high'] });
  expect(config.githubReadiness?.decisions).toMatchObject({
    review: asymmetric.objectContaining({ carryOverOnBaseMerge: false }),
    acceptance: { roles: ['product-acceptance'], carryOverOnBaseMerge: false },
  });
  expect(config.delivery.freshness).toBe('merge-result');
  expect(config.workflow?.management?.entrypoint).toBe(config.topology.entrypoint);
  const schedules = config.workflow?.management?.schedules;
  expect(schedules?.supervision.prompt).toContain('Clarify scope with OWNER');
  expect(schedules?.coordination.prompt).toContain('Leave routine READY handling, CI, and stage transitions to the workflow.');
  expect(config.scheduling).toBeUndefined();
}
