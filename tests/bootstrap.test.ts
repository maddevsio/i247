import { execFileSync } from 'node:child_process';
import { chmodSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { renderBriefing } from '../src/output/briefing.js';
import { startupContext } from '../src/bootstrap.js';
import { loadConfig } from '../src/config-file.js';
import { runCli } from '../src/cli.js';
import { commandHelp, roleCommands } from '../src/command-catalog.js';
import { authorize } from '../src/authorization.js';
import { createGithubTools, callTool } from '../src/tools.js';
import { actors, configuration } from './fixture.js';
import { temporaryDirectory } from './temp-directory.js';

describe('CLI bootstrap contract', () => {
  it('shows configured artifact language to every role in JSON and text, and routes the configured coordinator to the template', () => {
    const config = configuration();
    config.roles.dispatcher = config.roles.coordinator;
    delete config.roles.coordinator;
    config.topology.coordinator = 'dispatcher';
    for (const language of ['en', 'ru']) {
      config.projects['project-24-7'].language = language;
      for (const role of Object.keys(config.roles)) {
        const source = startupContext(config, role, 'project-24-7');
        const context = JSON.parse(source);
        const instruction = `Write issues, PRs, review comments, commits and docs in ${language}.`;
        expect(context.runtime).toContain('/current');
        expect(context.runtime).toContain('make -s -C');
        expect(context.project.language).toBe(language);
        expect(context.artifactGuidance).toBe(instruction);
        const text = renderBriefing(source);
        expect(text).toContain(`language: ${language}`);
        expect(text).toContain(instruction);
        if (role === 'dispatcher') {
          expect(context.taskCreation).toContain("Create tasks only with make task-new PROJECT='project-24-7' CONFIG='examples/factory.yaml' ROLE=dispatcher");
          expect(text).toContain('taskCreation: Create tasks only with make task-new');
          expect(context.commands).toContainEqual(expect.objectContaining({ command: 'make task-new' }));
          expect(context.taskTemplate).toBe('.github/ISSUE_TEMPLATE/task.md');
          expect(text).toContain('taskTemplate: .github/ISSUE_TEMPLATE/task.md');
        } else {
          expect(context.taskCreation).toBeNull();
          expect(text).not.toContain('taskCreation:');
          expect(context.commands).not.toContainEqual(expect.objectContaining({ command: 'make task-new' }));
          expect(context.taskTemplate).toBeNull();
          expect(text).not.toContain('taskTemplate:');
        }
      }
    }
    config.roles.dispatcher.permissions = [];
    expect(JSON.parse(startupContext(config, 'dispatcher', 'project-24-7')).taskCreation).toBeNull();
    const defaults = loadConfig('examples/two-target.yaml');
    expect(JSON.parse(startupContext(defaults, 'implementer', 'alpha')).artifactGuidance)
      .toBe('Write issues, PRs, review comments, commits and docs in en.');
  });
  it('gives the coordinator a concrete queue discovery command and the native five-minute cadence', () => {
    const config = configuration();
    const context = JSON.parse(startupContext(config, 'coordinator', 'project-24-7'));
    expect(context.queue.command).toBe("make board PROJECT='project-24-7' CONFIG='examples/factory.yaml'");
    expect(context.next).toContain('make board');
    expect(context.coordinationPolicy.nativeScheduleIntervalMs).toBe(300000);
    expect(JSON.parse(startupContext(config, 'implementer', 'project-24-7')).queue).toBeNull();
    delete config.projects['project-24-7'].githubReadiness;
    expect(JSON.parse(startupContext(config, 'coordinator', 'project-24-7')).queue).toBeNull();
  });
  it('publishes supported role commands and scoped authority without ghost endpoints', () => {
    const config = configuration();
    for (const role of Object.keys(config.roles)) {
      const context = JSON.parse(startupContext(config, role, 'project-24-7'));
      expect(JSON.stringify(context)).not.toContain('CONTRACT');
      expect(context.commands).toEqual(roleCommands(config, role));
      expect(context).not.toHaveProperty('tools');
      expect(context).not.toHaveProperty('stages');
      expect(context.project.root).toBe(process.cwd());
      expect(context.next).toContain('task-status');
    }
    const coordinator = JSON.parse(startupContext(config, 'coordinator', 'project-24-7'));
    expect(coordinator.commands.some((c: {command:string}) => c.command==='make task-update')).toBe(false);
    expect(coordinator.commands.some((c: {command:string}) => c.command==='make task-decision')).toBe(false);
    expect(coordinator.deliveryAuthority.scope).toContain('GitHub');
    expect(coordinator.coordinationPolicy.events.join(' ')).not.toContain('production.overview');
    expect(coordinator.profile).toMatchObject({ provider: 'claude', model: 'claude-opus-5-5' });
    expect(JSON.parse(startupContext(config, 'implementer', 'project-24-7')).profile.provider).toBe('codex');
    delete config.projects['project-24-7'].deliveryAuthority;
    delete config.projects['project-24-7'].githubReadiness;
    expect(JSON.parse(startupContext(config, 'reviewer', 'project-24-7'))).toMatchObject({deliveryAuthority:{kind:'user'},prReadiness:null,coordinationPolicy:null});
    config.capacitySource={command:['capacity'],cwd:'/tmp',cacheFile:'/tmp/capacity'};
    expect(JSON.parse(startupContext(config,'observer','project-24-7')).capacity.source).toBe('command');
  });
  it('shares execution schemas, rejects forbidden/inherited identities and keeps complete context in JSON', () => {
    const config = configuration();
    for (const role of ['missing','constructor']) {
      expect(()=>roleCommands(config,role)).toThrow('Unknown role');
      expect(()=>startupContext(config,role,'project-24-7')).toThrow('Unknown role');
      expect(()=>startupContext(config,'reviewer',role)).toThrow('Unknown project');
    }
    expect(commandHelp(config,'coordinator','task-update','project-24-7','examples/factory.yaml').schema).toHaveProperty('oneOf');
    expect(commandHelp(config,'reviewer','task-decision','project-24-7','examples/factory.yaml').command).toContain('SESSION=<actual-T3-thread-id>');
    expect(()=>commandHelp(config,'reviewer','task-update','project-24-7','examples/factory.yaml')).toThrow('unavailable');
    expect(()=>commandHelp(config,'reviewer','pr-status','project-24-7','examples/factory.yaml')).toThrow('supports');
    config.projects['project-24-7'].context.product='я'.repeat(10000);
    expect(JSON.parse(startupContext(config,'reviewer','project-24-7')).project.context.product).toBe(config.projects['project-24-7'].context.product);
    expect(()=>authorize(config,{role:'constructor',sessionId:'x'},'github.update')).toThrow('Forbidden');
    expect(()=>authorize(config,{role:'coordinator',sessionId:' '},'github.update')).toThrow('Forbidden');
    expect(()=>authorize(config,actors.reviewer,'github.update')).toThrow('Forbidden');
    expect(()=>createGithubTools(config,{role:'constructor',sessionId:'x'})).toThrow('Unknown role');
    expect(()=>createGithubTools(config,{role:'reviewer',sessionId:' '})).toThrow('empty session');
    expect(()=>callTool(createGithubTools(config,actors.reviewer),'github.update',{})).toThrow('unavailable');
  });
  it('exposes CLI help/schema and rejects retired runtime or malformed startup', () => {
    const output:string[]=[];const write=(value:string)=>output.push(value);
    runCli(['--format', 'json', 'help'],write);const help=output.pop();expect(help).toContain('make task-decision');expect(help).toContain('make ci-check PHASE=identity|install|gates|summary');
    const args=['--config','examples/factory.yaml','--role','reviewer','--project','project-24-7'];
    runCli(['--format', 'json', ...args,'briefing'],write);expect(JSON.parse(output.pop()!).role).toBe('reviewer');
    runCli(['--format', 'json', ...args,'command-help','task-decision'],write);expect(JSON.parse(output.pop()!).schema).toBeDefined();
    expect(()=>runCli(['--format', 'json', '--config','examples/factory.yaml','--role','reviewer','--project','missing','command-help','task-decision'],write)).toThrow('Unknown project');
    expect(()=>commandHelp(configuration(),'reviewer','task-decision','missing','config.yaml')).toThrow('Unknown project');
    const handoff=JSON.parse(startupContext(configuration(),'reviewer','project-24-7','alternate config.yaml'));
    expect(handoff.next).toContain("PROJECT='project-24-7' CONFIG='alternate config.yaml'");
    expect(handoff.prReadiness.start).toContain("PROJECT='project-24-7' CONFIG='alternate config.yaml'");
    expect(commandHelp(configuration(),'reviewer','task-decision','project-24-7','alternate config.yaml').command).toContain("PROJECT='project-24-7' CONFIG='alternate config.yaml'");
    for (const flag of ['--config','--role','--project']) {
      const missing=args.slice();missing.splice(missing.indexOf(flag),2);
      expect(()=>runCli(['--format', 'json', ...missing,'briefing'],write)).toThrow('requires');
      expect(()=>runCli(['--format', 'json', ...missing,'command-help','task-decision'],write)).toThrow('requires');
    }
    expect(()=>runCli(['--format', 'json', ...args,'command-help'],write)).toThrow('requires');
    expect(()=>runCli(['--format', 'json', ...args,'--session','x','briefing'],write)).toThrow('accepts only');
    expect(()=>runCli(['--format', 'json', ...args,'briefing','extra'],write)).toThrow('accepts only');
    expect(()=>runCli(['--format', 'json', ...args,'--revision','x','briefing'],write)).toThrow('selectors');
    for(const command of ['serve','call','tools','github-serve'])expect(()=>runCli(['--format', 'json', command],write)).toThrow('Unknown command');
  });
  it('executes the public Make bootstrap from source', () => {
    const text=execFileSync('make',['--no-print-directory','briefing','FORMAT=json','ROLE=coordinator','PROJECT=project-24-7'],{encoding:'utf8', timeout: 30000});
    expect(JSON.parse(text).commands).toContainEqual(expect.objectContaining({command:'make task-assign'}));
    expect(()=>execFileSync('make',['--no-print-directory','briefing','FORMAT=json','ROLE=','PROJECT=project-24-7'],{stdio:'pipe', timeout: 30000})).toThrow();
    expect(()=>execFileSync('make',['--no-print-directory','briefing','FORMAT=json','ROLE=reviewer','PROJECT='],{stdio:'pipe', timeout: 30000})).toThrow();
  }, 60000);
  it('keeps each selected target in executable bootstrap and command-help handoffs', () => {
    for (const project of ['alpha', 'beta']) {
      const config = 'examples/two-target.yaml';
      const bootstrap = JSON.parse(execFileSync('make', ['--no-print-directory', 'briefing', 'FORMAT=json', 'ROLE=implementer', `PROJECT=${project}`, `CONFIG=${config}`], { encoding: 'utf8', timeout: 30000 }));
      const selectors = `PROJECT='${project}' CONFIG='${config}'`;
      for (const command of [bootstrap.prReadiness.start, bootstrap.prReadiness.check]) expect(command).toContain(selectors);
      expect(bootstrap.next).toContain('docs/task-verbs.md');
      const guidance = `make --no-print-directory command-help FORMAT=json ROLE=implementer ${selectors} COMMAND=task-update`;
      const help = JSON.parse(execFileSync('sh', ['-c', guidance], { encoding: 'utf8', timeout: 30000 }));
      expect(help.command).toContain(selectors);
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
        const bootstrap = JSON.parse(startupContext(loadConfig('examples/two-target.yaml'), 'implementer', project, 'examples/two-target.yaml'));
        for (const handoff of [bootstrap.prReadiness.start, bootstrap.prReadiness.check]) {
          writeFileSync(log, '');
          const command = handoff.replace('make ', 'make --no-print-directory FORMAT=json ').replace('ISSUE=N', 'ISSUE=8').replace('PR=N', 'PR=17')
            .replace('SHA=<full-head-sha>', `SHA=${'a'.repeat(40)}`);
          expect(() => execFileSync('sh', ['-c', command], { env, stdio: 'pipe', timeout: 30000 })).toThrow();
          expect(readFileSync(log, 'utf8')).toContain(`repos/example/${project}/`);
          expect(readFileSync(log, 'utf8')).not.toContain(`repos/example/${project === 'alpha' ? 'beta' : 'alpha'}/`);
        }
      }
    } finally { temp.remove(); }
  }, 60000);
});

it('main executes the same CLI entry and writes one bootstrap document', async () => {
  const { vi } = await import('vitest');
  const previous = process.argv;
  process.argv = ['node','src/main.ts','--format','json','--config','examples/factory.yaml','--role','observer','--project','project-24-7','briefing'];
  const write = vi.spyOn(process.stdout,'write').mockReturnValue(true);
  try { await import('../src/main.js'); expect(JSON.parse(String(write.mock.calls[0][0])).role).toBe('observer'); }
  finally { process.argv=previous;write.mockRestore(); }
});


it('renders briefing with large context pointers without inheriting the JSON bootstrap budget', async () => {
  const temp = temporaryDirectory('long-briefing-');
  try {
    const config = configuration();
    config.projects['project-24-7'].context.product = 'Context pointer '.repeat(2000);
    const path = join(temp.path, 'config.yaml');
    writeFileSync(path, (await import('yaml')).stringify(config));
    const output: string[] = [];
    runCli(['--config', path, '--role', 'implementer', '--project', 'project-24-7', 'briefing'], value => output.push(value));
    expect(output[0]).toContain('context.product: ' + config.projects['project-24-7'].context.product.slice(0, 300) + '… (full: FORMAT=json)');
    expect(output[0]).toContain('commands: make task-result');
    expect(output[0].trim().split('\n').at(-1)).toMatch(/^next:/);
    runCli(['--config', path, '--role', 'implementer', '--project', 'project-24-7', '--format', 'json', 'briefing'], value => output.push(value));
    expect(JSON.parse(output[1]).project.context.product).toBe(config.projects['project-24-7'].context.product);
  } finally { temp.remove(); }
});

it('briefs implementers on fast local feedback and one exact-SHA CI dispatch', () => {
  const context = startupContext(loadConfig('examples/factory.yaml'), 'implementer', 'project-24-7');
  expect(context).toContain('make check-fast');
  expect(context).toContain('dispatch once per ci-status hint');
  expect(context).toContain('Exact-SHA CI must pass make check');
  expect(renderBriefing(context)).toContain('make check-fast');
});

it('shows every configured launch profile only to the coordinator in text and JSON', () => {
  const config = loadConfig('examples/factory.yaml');
  const source = startupContext(config, 'coordinator', 'project-24-7');
  const launch = JSON.parse(source).launch;
  const rendered = renderBriefing(source);
  expect(launch).toHaveLength(Object.keys(config.roles).length);
  expect(launch).toContainEqual({ role: 'coordinator', profile: 'coordinator', provider: 'claude', model: 'claude-opus-5-5', effort: 'medium' });
  for (const [role, profile, effort] of [
    ['implementer', 'default', 'high'],
    ['reviewer', 'decision', 'medium'],
    ['acceptor', 'decision', 'medium'],
    ['observer', 'default', 'high'],
  ]) {
    expect(launch).toContainEqual({ role, profile, provider: 'codex', model: 'gpt-6.1-sol', effort });
    expect(rendered).toContain(`launch: role: ${role} · profile: ${profile} · provider: codex · model: gpt-6.1-sol · effort: ${effort}`);
  }
  expect(JSON.parse(startupContext(config, 'implementer', 'project-24-7')).launch).toBeNull();
});

it('preserves literal Make commands in nested profile and launch options', () => {
  const config = configuration();
  const options = { prompt: 'make review', nested: { args: ['make task-status', 'make decide'] } };
  for (const profile of Object.values(config.profiles)) profile.options = options;
  for (const role of ['coordinator', 'implementer']) {
    const context = JSON.parse(startupContext(config, role, 'project-24-7'));
    expect(context.profile.options).toEqual(options);
    if (role === 'coordinator') {
      for (const launch of context.launch) expect(launch.options).toEqual(options);
    }
    expect(context.next).toContain("PROJECT='project-24-7'");
  }
});


it('refuses the retired project selector with the new id before reading config', () => {
  expect(() => runCli(['briefing', '--project', 'sample', '--role', 'coordinator'], () => {}))
    .toThrow('PROJECT=sample was renamed; use PROJECT=project-24-7');
});
