import { execFileSync } from 'node:child_process';
import { chmodSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { startupContext } from '../src/bootstrap.js';
import * as cli from '../src/cli.js';
import { commandHelp } from '../src/command-catalog.js';
import { loadConfig } from '../src/config-file.js';
import { targetExample } from './bootstrap-fixture.js';
import { scopedConfigFile, configuration } from './fixture.js';
import { temporaryDirectory } from './temp-directory.js';

const fixtureFile = scopedConfigFile();

it('exposes CLI help/schema and rejects retired runtime or malformed startup', () => {
  const output:string[]=[];  const write=(value:string)=>output.push(value);
  cli.runCli(['--format', 'json', 'help'],write);  const help=output.pop();  expect(help).toContain('i247 task-decision');  expect(help).toContain('make setup | check');
  const args=['--config', fixtureFile.path,'--role','reviewer','--project','example'];
  cli.runCli(['--format', 'json', ...args,'briefing'],write);  expect(JSON.parse(output.pop()!).role).toBe('reviewer');
  cli.runCli(['--format', 'json', ...args,'command-help','task-decision'],write);  expect(JSON.parse(output.pop()!).schema).toBeDefined();
  expect(()=>cli.runCli(['--format', 'json', '--config', fixtureFile.path,'--role','reviewer','--project','missing','command-help','task-decision'],write)).toThrow('Unknown project');
  expect(()=>commandHelp(configuration(),'reviewer','task-decision','missing','config.yaml')).toThrow('Unknown project');
  const handoff=JSON.parse(startupContext(configuration(),'reviewer','example','alternate config.yaml'));
  expect(handoff.next).toContain("--project 'example' --config 'alternate config.yaml'");
  expect(handoff.prReadiness.start).toContain("--project 'example' --config 'alternate config.yaml'");
  expect(commandHelp(configuration(),'reviewer','task-decision','example','alternate config.yaml').command).toContain("--config 'alternate config.yaml'");
  for (const flag of ['--config','--role','--project']) {
    const missing=args.slice();missing.splice(missing.indexOf(flag),2);
    expect(()=>cli.runCli(['--format', 'json', ...missing,'briefing'],write)).toThrow('requires');
    if (flag === '--role') {
      cli.runCli(['--format', 'json', ...missing, 'command-help', 'task-update'], write);
      expect(JSON.parse(output.pop()!).schema).toBeDefined();
    } else expect(()=>cli.runCli(['--format', 'json', ...missing,'command-help','task-decision'],write)).toThrow('requires');
  }
  expect(()=>cli.runCli(['--format', 'json', ...args,'command-help'],write)).toThrow('requires');
  expect(()=>cli.runCli(['--format', 'json', ...args,'--session','x','briefing'],write)).toThrow('schema-valid input');
  expect(()=>cli.runCli(['--format', 'json', ...args,'briefing','extra'],write)).toThrow('accepts only');
  expect(()=>cli.runCli(['--format', 'json', ...args,'--revision','x','briefing'],write)).toThrow('schema-valid input');
  for(const command of ['serve','call','tools','github-serve'])expect(()=>cli.runCli(['--format', 'json', command],write)).toThrow('Unknown command');
});

it('executes the public Make bootstrap from source', () => {
  const text=execFileSync('bin/i247',['briefing','--format','json','--role','implementer','--project','i247'],{encoding:'utf8', timeout: 30000});
  expect(JSON.parse(text).commands).toContainEqual(expect.objectContaining({command:'i247 task-start'}));
  expect(()=>execFileSync('bin/i247',['briefing','--format','json','--role','','--project','i247'],{stdio:'pipe', timeout: 30000})).toThrow();
  expect(()=>execFileSync('bin/i247',['briefing','--format','json','--role','reviewer','--project',''],{stdio:'pipe', timeout: 30000})).toThrow();
}, 60000);

it('keeps each selected target in executable bootstrap and command-help handoffs', () => {
  for (const project of ['alpha', 'beta']) {
    const config = targetExample;
    const bootstrap = JSON.parse(execFileSync('bin/i247', ['briefing', '--format', 'json', '--role', 'implementer', '--project', project, '--config', config], { encoding: 'utf8', timeout: 30000 }));
    const selectors = `--project '${project}' --config '${config}'`;
    for (const command of [bootstrap.prReadiness.start, bootstrap.prReadiness.check]) expect(command).toContain(selectors);
    expect(bootstrap.next).toContain('docs/task-verbs.md');
    const guidance = `${process.cwd()}/bin/i247 command-help --format json --role implementer ${selectors} task-update`;
    const help = JSON.parse(execFileSync('sh', ['-c', guidance], { encoding: 'utf8', timeout: 30000 }));
    expect(help.command).toContain(`--config '${config}'`);
    expect(help.command).not.toContain('--project');
    expect(help.next).toContain(selectors);
  }
}, 60000);

it('routes generated status and delivery handoffs to each selected repository', () => {
  const temp = temporaryDirectory('handoff-gh-');
  try {
    const log = join(temp.path, 'calls');
    const gh = join(temp.path, 'gh');
    writeFileSync(gh, '#!/bin/sh\nprintf "%s\\n" "$*" >> "$HANDOFF_LOG"\nexit 1\n'); chmodSync(gh, 0o755);
    const env = { ...process.env, PATH: `${temp.path}:${process.env.PATH}`, HANDOFF_LOG: log };
    for (const project of ['alpha', 'beta']) {
      const bootstrap = JSON.parse(startupContext(loadConfig(targetExample), 'implementer', project, targetExample));
      for (const handoff of [bootstrap.prReadiness.start, bootstrap.prReadiness.check]) {
        writeFileSync(log, '');
        const command = handoff.replace('i247 ', `${process.cwd()}/bin/i247 --format json `).replace('--issue N', '--issue 8').replace('--pr N', '--pr 17')
          .replace('--sha <full-head-sha>', `--sha ${'a'.repeat(40)}`);
        expect(() => execFileSync('sh', ['-c', command], { env, stdio: 'pipe', timeout: 30000 })).toThrow();
        expect(readFileSync(log, 'utf8')).toContain(`repos/example/${project}/`);
        expect(readFileSync(log, 'utf8')).not.toContain(`repos/example/${project === 'alpha' ? 'beta' : 'alpha'}/`);
      }
    }
  } finally { temp.remove(); }
}, 60000);

it('main executes the same CLI entry and writes one bootstrap document', async () => {
  const { vi } = await import('vitest');
  const previous = process.argv;
  process.argv = ['node','src/main.ts','--format','json','--config', fixtureFile.path,'--role','observer','--project','example','briefing'];
  const write = vi.spyOn(process.stdout,'write').mockReturnValue(true);
  try { await import('../src/main.js'); expect(JSON.parse(String(write.mock.calls[0][0])).role).toBe('observer'); }
  finally { process.argv=previous;write.mockRestore(); }
});
