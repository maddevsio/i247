import { expect, it } from 'vitest';
import * as bootstrapOwner from '../../src/bootstrap/bootstrap.js';
import { runCli } from '../../src/cli/cli.js';
import { commandHelp } from '../../src/cli/command-catalog.js';
import * as briefingOutput from '../../src/output/briefing.js';
import { renderHelp } from '../../src/output/command-help.js';
import { scopedConfigFile, configuration } from '../fixtures/fixture.js';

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
      const help = commandHelp(config, role, command, 'example', 'config/i247.yaml');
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
    expect(() => commandHelp(config, 'implementer', command, 'example', 'config/i247.yaml')).toThrow('Command unavailable');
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

it('exposes CLI help/schema and rejects retired runtime or malformed startup', () => {
  const output:string[]=[];  const write=(value:string)=>output.push(value);
  runCli(['--format', 'json', 'help'],write);  const help=output.pop();  expect(help).toContain('i247 task-decision');  expect(help).toContain('make setup | check');
  const args=['--config', fixtureFile.path,'--role','reviewer','--project','example'];
  runCli(['--format', 'json', ...args,'briefing'],write);  expect(JSON.parse(output.pop()!).role).toBe('reviewer');
  runCli(['--format', 'json', ...args,'command-help','task-decision'],write);  expect(JSON.parse(output.pop()!).schema).toBeDefined();
  expect(()=>runCli(['--format', 'json', '--config', fixtureFile.path,'--role','reviewer','--project','missing','command-help','task-decision'],write)).toThrow('Unknown project');
  expect(()=>commandHelp(configuration(),'reviewer','task-decision','missing','config.yaml')).toThrow('Unknown project');
  const handoff=JSON.parse(bootstrapOwner.startupContext(configuration(),'reviewer','example','alternate config.yaml'));
  expect(handoff.next).toContain("--project 'example' --config 'alternate config.yaml'");
  expect(handoff.prReadiness.start).toContain("--project 'example' --config 'alternate config.yaml'");
  expect(commandHelp(configuration(),'reviewer','task-decision','example','alternate config.yaml').command).toContain("--config 'alternate config.yaml'");
  for (const flag of ['--config','--role','--project']) {
    const missing=args.slice();missing.splice(missing.indexOf(flag),2);
    expect(()=>runCli(['--format', 'json', ...missing,'briefing'],write)).toThrow('requires');
    if (flag === '--role') {
      runCli(['--format', 'json', ...missing, 'command-help', 'task-update'], write);
      expect(JSON.parse(output.pop()!).schema).toBeDefined();
    } else expect(()=>runCli(['--format', 'json', ...missing,'command-help','task-decision'],write)).toThrow('requires');
  }
  expect(()=>runCli(['--format', 'json', ...args,'command-help'],write)).toThrow('requires');
  expect(()=>runCli(['--format', 'json', ...args,'--session','x','briefing'],write)).toThrow('schema-valid input');
  expect(()=>runCli(['--format', 'json', ...args,'briefing','extra'],write)).toThrow('accepts only');
  expect(()=>runCli(['--format', 'json', ...args,'--revision','x','briefing'],write)).toThrow('schema-valid input');
  for(const command of ['serve','call','tools','github-serve'])expect(()=>runCli(['--format', 'json', command],write)).toThrow('Unknown command');
});
