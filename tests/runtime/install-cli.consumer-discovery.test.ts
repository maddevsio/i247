import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { expect, it, vi } from 'vitest';
import { runCli } from '../../src/cli/cli.js';
vi.mock('../../src/github/github-process.js', () => ({ githubExec: vi.fn(() => { throw new Error('Unexpected GitHub access'); }) }));
import { stringify } from 'yaml';
import { installCli } from '../../src/runtime/install-cli.js';
import { configuration } from '../fixtures/config-fixture.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { packageLauncherScenario } from '../fixtures/launcher/source-checkout.js';
import { readTrackedConfig } from '../../src/config/tracked-config.js';

function consumer(root: string, id: string) {
  const config = configuration();
  config.id = id; config.root = '.'; config.context = { entry: 'README.md' };
  for (const role of Object.values(config.roles)) delete role.context;
  config.githubReadiness!.repository = `outside/${id}`;
  config.githubReadiness!.ciSource!.repository = `outside/${id}`;
  writeFileSync(join(root, 'README.md'), '# Own unrelated README\n');
  writeFileSync(join(root, 'i247.yaml'), stringify(config));
}

it.each(['runtime', 'user'])('selects the external project through the %s launcher and refuses a missing config', async launcher => {
  const release = packageLauncherScenario();
  const external = temporaryDirectory('launcher-consumer-');
  try {
    cpSync(resolve('dist'), join(release.path, 'dist'), { recursive: true, filter: path => !path.startsWith(resolve('dist/code-quality')) });
    symlinkSync(resolve('node_modules'), join(release.path, 'node_modules'), 'dir');
    writeFileSync(join(release.path, '.verified-runtime.json'), '{}');
    consumer(release.path, 'packaged-wrong-project');
    mkdirSync(join(release.path, 'runtime/bin'), { recursive: true });
    symlinkSync('..', join(release.path, 'runtime/current'));
    const runtime = join(release.path, 'runtime/bin/i247');
    symlinkSync('../current/bin/i247', runtime);
    const binary = launcher === 'runtime' ? runtime : installCli(release.path, join(release.path, 'user-bin'));
    const traps = join(external.path, 'traps'); mkdirSync(traps);
    const calls = join(external.path, 'github-calls');
    writeFileSync(join(traps, 'gh'), `#!/bin/sh\nprintf called >> '${calls}'\nexit 91\n`, { mode: 0o755 });
    const root = join(external.path, 'project'); const nested = join(root, 'docs');
    mkdirSync(nested, { recursive: true });
    const run = (args: string[], cwd: string) => spawnSync(binary, args, { cwd, encoding: 'utf8', timeout: 15000,
      env: { ...process.env, PATH: `${traps}:${dirname(process.execPath)}` } });
    const before = readdirSync(root, { recursive: true });
    for (const cwd of [root, nested]) {
      const missing = run(['config', 'check'], cwd);
      expect(missing.status, missing.stdout + missing.stderr).toBe(2);
      expect(missing.stderr).toContain('i247.yaml');
      expect(missing.stderr).toContain('missing');
      expect(missing.stderr).toContain('i247 init');
      expect(missing.stdout).not.toContain(release.path);
    }
    const labels = run(['config', 'labels', '--role', 'coordinator', '--session', 'consumer'], nested);
    expect(labels.status).toBe(2);
    expect(labels.stderr).toContain('i247 init');
    expect(run(['init', '--help'], root).status).toBe(0);
    expect(readdirSync(root, { recursive: true })).toEqual(before);
    consumer(root, 'consumer');
    for (const cwd of [root, nested]) {
      const checked = run(['config', 'check'], cwd);
      expect(checked.status, checked.stderr).toBe(0);
      expect(checked.stdout).toContain(join(root, 'i247.yaml'));
      const briefing = run(['briefing', '--role', 'implementer', '--issue', '8'], cwd);
      expect(briefing.status, briefing.stderr).toBe(0);
      expect(briefing.stdout).toContain("next: 'i247' --project 'consumer' task-status --issue 8");
    }
    const explicit = run(['config', 'check', '--config', join(root, 'i247.yaml')], external.path);
    expect(explicit.status, explicit.stderr).toBe(0);
    expect(explicit.stdout).toContain(join(root, 'i247.yaml'));
    const action = await selectedAction(external.path, join(root, 'i247.yaml'));
    expect(action).toBe(`'i247' --project 'consumer' --config '${join(root, 'i247.yaml')}' task-status --issue 8`);
    switchReviewGuidance(root, run);
    expect(existsSync(calls)).toBe(false);
  } finally { external.remove(); release.remove(); }
}, 60000);

function switchReviewGuidance(root: string, run: (args: string[], cwd: string) => ReturnType<typeof spawnSync>) {
  const config = readTrackedConfig('i247.yaml');
  config.root = root;
  config.context = { entry: 'README.md' };
  for (const role of Object.values(config.roles)) delete role.context;
  const guidance = () => {
    const result = run(['briefing', '--role', 'implementer', '--issue', '8', '--section', 'validation'], root);
    expect(result.status, String(result.stderr)).toBe(0);
    return String(result.stdout);
  };
  delete config.workflow!.stages.review.requires;
  writeFileSync(join(root, 'i247.yaml'), stringify(config));
  expect(guidance()).toContain('Independent review requires the current result and green CI');
  config.workflow!.stages.review.requires = ['TASK-IMPL'];
  writeFileSync(join(root, 'i247.yaml'), stringify(config));
  expect(guidance()).toContain('Independent review may proceed while CI runs');
  config.workflow!.stages.review.requires = ['TASK-IMPL', 'TASK-CHECK'];
  writeFileSync(join(root, 'i247.yaml'), stringify(config));
  expect(guidance()).toContain('Independent review requires the current result and green CI');
}

async function selectedAction(cwd: string, config: string) {
  const previous = process.cwd();
  let output = '';
  try {
    process.chdir(cwd);
    await runCli(['briefing', '--config', config, '--role', 'implementer', '--issue', '8', '--section', 'nextCommand'], text => { output += text; });
    return JSON.parse(output);
  } finally { process.chdir(previous); }
}
