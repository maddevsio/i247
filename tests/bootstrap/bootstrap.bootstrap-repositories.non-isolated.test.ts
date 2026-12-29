import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { runCli } from '../../src/cli/cli.js';
import { shellCommands } from '../../tools/documentation/shell.js';
import { execFileSync, spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';
import { z } from 'zod';
import * as bootstrapOwner from '../../src/bootstrap/bootstrap.js';
import * as configOwner from '../../src/config/file.js';
import { testBootstrapTargets, handoffTransport } from '../fixtures/bootstrap-fixture.js';

import { prepareOnboardingGit } from '../fixtures/onboarding/startup.js';

const commandTextSchema = z.string();
const helpCommandSchema = z.object({ command: commandTextSchema });
const briefingPlanSchema = z.object({
  expected: z.object({ help: z.array(helpCommandSchema) }),
  briefing: z.object({ nextCommand: commandTextSchema }),
});
const onboardingSchema = z.looseObject({ next: commandTextSchema });
const diagnosticsSchema = onboardingSchema.extend({ step: z.string().optional() });

it('routes generated status and delivery handoffs to each selected repository', () => {
  const { paths: targetConfigs } = testBootstrapTargets("operator's targets-");
  const transport = handoffTransport();
  try {
    for (const project of ['alpha', 'beta'] as const) {
      const bootstrap = bootstrapOwner.readStartupBriefing(bootstrapOwner.startupContext(configOwner.loadConfig(targetConfigs[project]), 'implementer', project, targetConfigs[project]));
      const readiness = bootstrap.prReadiness;
      if (!readiness) throw new Error('Expected project readiness guidance');
      for (const handoff of [readiness.start, readiness.check]) {
        transport.reset();
        const command = handoff.replace(/^i247 /, './bin/i247 --format json ').replace('--issue N', '--issue 8').replace('--pr N', '--pr 17')
          .replace('--sha <full-head-sha>', `--sha ${'a'.repeat(40)}`);
        expect(() => execFileSync('sh', ['-c', command], { env: transport.env, stdio: 'pipe', timeout: 30000 })).toThrow();
        expect(transport.calls()).toContain(`repos/example/${project}/`);
        expect(transport.calls()).not.toContain(`repos/example/${project === 'alpha' ? 'beta' : 'alpha'}/`);
      }
    }
  } finally { transport.remove(); }
}, 60000);


function installationRoots(alphaName: string, betaName: string, organizations = { alpha: 'example', beta: 'example' }) {
  const { paths: targetConfigs } = testBootstrapTargets();
  const base = resolve(dirname(targetConfigs.alpha), '..');
  const roots = { alpha: join(base, alphaName), beta: join(base, betaName) };
  for (const id of ['alpha', 'beta'] as const) {
    mkdirSync(roots[id]);
    prepareOnboardingGit(join(base, 'targets', id));
    const config = readFileSync(targetConfigs[id], 'utf8').replaceAll(`example/${id}`, `${organizations[id]}/${id}`);
    writeFileSync(join(roots[id], 'i247.yaml'), config);
  }
  return { ...roots, selected: join(roots.alpha, 'i247.yaml') };
}

it('replays an explicit Alpha briefing generated in Alpha without using Beta discovery', async () => {
  const original = process.cwd();
  const binary = resolve('bin/i247');
  const { alpha, beta, selected } = installationRoots('alpha', 'beta');
  const request = join(alpha, 'request.json');
  writeFileSync(request, JSON.stringify({ config: 'i247.yaml', issue: '8', section: 'nextCommand' }));
  const transport = handoffTransport();
  try {
    for (const selectors of [
      ['--config', 'i247.yaml', '--issue', '8', '--section', 'nextCommand'],
      ['--input', request],
    ]) {
      process.chdir(alpha);
      let output = '';
      await runCli(['briefing', '--role', 'reviewer', ...selectors], text => { output += text; });
      const [command] = shellCommands(commandTextSchema.parse(JSON.parse(output)));
      expect(command.slice(0, 3)).toEqual(['i247', '--config', selected]);
      transport.reset();
      expect(() => execFileSync(binary, command.slice(1), { cwd: beta, env: transport.env, stdio: 'pipe', timeout: 15000 })).toThrow();
      expect(transport.calls()).toContain('repos/example/alpha/issues/8');
      expect(transport.calls()).not.toContain('repos/example/beta/');
    }
  } finally { process.chdir(original); transport.remove(); }
}, 60000);

it('replays command-help and onboarding commands against the selected Alpha config from Beta', () => {
  const binary = resolve('bin/i247');
  const { alpha, beta, selected } = installationRoots("Alpha's installation", 'Beta installation', { alpha: 'alpha-org', beta: 'beta-org' });
  writeFileSync(join(alpha, 'help.json'), JSON.stringify({ command: 'config', config: 'i247.yaml' }));
  writeFileSync(join(alpha, 'hello.json'), JSON.stringify({ config: 'i247.yaml' }));
  writeFileSync(join(beta, 'request.json'), JSON.stringify({ command: 'show' }));

  const transport = handoffTransport();
  const run = (cwd: string, args: string[]) => execFileSync(binary, args, { cwd, env: transport.env, encoding: 'utf8', timeout: 15000 });
  const replay = (line: string) => shellCommands(line)[0].slice(1);
  try {
    const role = ['--role', 'coordinator', '--format', 'json'];
    const explicit = ['--config', 'i247.yaml'];
    for (const selectors of [['config', ...explicit], ['--input', 'help.json']]) {
      const help = helpCommandSchema.parse(JSON.parse(run(alpha, ['command-help', ...role, ...selectors])));
      expect(JSON.parse(run(beta, [...replay(help.command), '--format', 'json'])) as unknown).toHaveProperty('project', 'alpha');
    }
    const plan = briefingPlanSchema.parse(JSON.parse(run(alpha, ['briefing', '--role', 'reviewer', ...explicit, '--dry-run', '--format', 'json'])));
    const review = plan.expected.help.find(help => help.command.startsWith('i247 review '));
    expect(replay(review!.command).slice(0, 3)).toEqual(['review', '--config', selected]);
    expect(shellCommands(plan.briefing.nextCommand)[0].slice(0, 3)).toEqual(['i247', '--config', selected]);
    expect(JSON.parse(run(beta, ['config', 'show', '--format', 'json'])) as unknown).toHaveProperty('project', 'beta');

    const hello = onboardingSchema.parse(JSON.parse(run(alpha, ['hello', '--input', 'hello.json', '--format', 'json'])));
    transport.reset();
    const diagnostics = diagnosticsSchema.parse(JSON.parse(run(beta, [...replay(hello.next), '--format', 'json'])));
    expect(diagnostics.step, JSON.stringify({ hello, diagnostics })).toBe('task-fields');
    expect(transport.calls()).toContain('"owner":"alpha-org"');
    expect(transport.calls()).not.toContain('beta-org');
    const relativeDiagnostics = diagnosticsSchema.parse(JSON.parse(run(alpha, ['diagnostics', ...explicit, '--format', 'json'])));
    expect(relativeDiagnostics.next).toBe(diagnostics.next);
    expect(run(beta, replay(relativeDiagnostics.next))).toContain(`Config valid: ${selected}`);

    const valid = readFileSync(selected, 'utf8');
    writeFileSync(selected, valid + '\noperational: {driver: file, path: bad-overlay.yaml}\n');
    writeFileSync(join(alpha, 'bad-overlay.yaml'), '[bad overlay]');
    const overlay = onboardingSchema.parse(JSON.parse(run(alpha, ['hello', ...explicit, '--format', 'json'])));
    expect(overlay.checked).toContain('Effective configuration is invalid');
    expect(JSON.parse(run(beta, [...replay(overlay.next), '--format', 'json'])) as unknown).toHaveProperty('checked', expect.stringContaining('bad-overlay.yaml'));

    writeFileSync(selected, 'invalid: config');
    const invalid = onboardingSchema.parse(JSON.parse(run(alpha, ['hello', ...explicit, '--format', 'json'])));
    const setup = onboardingSchema.parse(JSON.parse(run(beta, [...replay(invalid.next), '--format', 'json'])));
    const checked = spawnSync(binary, [...replay(setup.next), '--format', 'json'], {
      cwd: beta, env: transport.env, encoding: 'utf8', timeout: 15000,
    });
    expect(checked.status).toBe(2);
    expect(JSON.parse(checked.stdout) as unknown).toHaveProperty('valid', false);
  } finally { transport.remove(); }
}, 60000);
