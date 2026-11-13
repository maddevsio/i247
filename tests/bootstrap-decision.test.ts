import { expect, it } from 'vitest';
import * as bootstrapOwner from '../src/bootstrap.js';
import { runCli } from '../src/cli.js';
import { commandHelp } from '../src/command-catalog.js';
import * as briefingOutput from '../src/output/briefing.js';
import { renderHelp } from '../src/output/command-help.js';
import { scopedConfigFile, configuration } from './fixture.js';

const fixtureFile = scopedConfigFile();

it('explains command-owned headers and body-only NOTES in decision briefing and help', () => {
  const config = configuration();
  const instructions = [
    'The command writes the header <marker>: <VERDICT> @ <sha> and the request marker.',
    'Write only the body in NOTES: findings / Checked / For a human, as required; do not repeat the header or request marker.',
  ];
  for (const role of ['reviewer', 'acceptor']) {
    const source = bootstrapOwner.startupContext(config, role, 'example');
    for (const output of [source, briefingOutput.renderBriefing(source)]) {
      for (const instruction of instructions) expect(output).toContain(instruction);
    }
    for (const command of role === 'reviewer' ? ['review', 'decide'] : ['decide']) {
      const help = commandHelp(config, role, command, 'example', 'examples/factory.yaml');
      expect(help.command).toContain(`i247 ${command} --config`);
      expect(help.command).not.toContain('--project');
      expect(help.command).toContain('--input request.json');
      expect(help.flags).toContain('--text');
      for (const format of ['text', 'json']) {
        const output: string[] = [];
        runCli(['--config', fixtureFile.path, '--project', 'example', '--role', role, '--format', format, 'command-help', command], value => output.push(value));
        for (const instruction of instructions) {
          expect(output.join('')).toContain(instruction);
          expect(renderHelp(help)).toContain(instruction);
        }
      }
    }
  }
  for (const command of ['review', 'decide']) {
    expect(() => commandHelp(config, 'implementer', command, 'example', 'examples/factory.yaml')).toThrow('Command unavailable');
  }
  expect(JSON.parse(bootstrapOwner.startupContext(config, 'implementer', 'example')).decisionGuidance).toBeNull();
});

it('directs every specialist to download and inspect task-status attachments immediately', () => {
  const config = configuration();
  for (const role of ['implementer', 'reviewer', 'acceptor']) {
    const source = bootstrapOwner.startupContext(config, role, 'example');
    expect(source).toContain('--attachments <your-worktree>/.state/attachments');
    expect(briefingOutput.renderBriefing(source)).toContain('look at the images');
  }
});

it('briefs implementers and code reviewers on the enforced structure limits', () => {
  const config = configuration();
  const guidance = 'Structure limits: complexity 15; function 60 lines; depth 4; module 300 lines (blank lines and comments excluded). Extract a module rather than grow a function.';
  for (const role of ['implementer', 'reviewer']) {
    const source = bootstrapOwner.startupContext(config, role, 'example');
    expect(source).toContain(guidance);
    const rendered = briefingOutput.renderBriefing(source);
    expect(rendered.split('\n').filter(line => line.includes(guidance))).toHaveLength(1);
  }
  const product = briefingOutput.renderBriefing(bootstrapOwner.startupContext(config, 'acceptor', 'example'));
  expect(product).not.toContain(guidance);
  expect(product.trim().split('\n').length).toBeLessThanOrEqual(10);
});
