import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { renderBriefing } from '../src/output/briefing.js';
import { startupContext } from '../src/bootstrap.js';
import { parseConfig } from '../src/config.js';
import { loadConfig } from '../src/config-file.js';
import { runCli } from '../src/cli.js';
import { renderHelp } from '../src/output/command-help.js';
import { commandHelp, roleCommands } from '../src/command-catalog.js';
import { authorize } from '../src/authorization.js';
import { createGithubTools, callTool } from '../src/tools.js';
import { actors, configuration, twoTargetConfigFile } from './fixture.js';
import { temporaryDirectory } from './temp-directory.js';

const targets = twoTargetConfigFile();
afterAll(() => targets.remove());
const targetExample = targets.path;

describe('CLI bootstrap contract', () => {
  it('shows configured artifact language to every role in JSON and text, and routes the configured coordinator to the template', () => {
    const config = configuration();
    config.roles.dispatcher = config.roles.coordinator;
    delete config.roles.coordinator;
    config.topology.coordinator = 'dispatcher';
    for (const language of ['en', 'ru']) {
      config.projects.sample.language = language;
      for (const role of Object.keys(config.roles)) {
        const source = startupContext(config, role, 'sample');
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
          expect(context.taskCreation).toContain("Create tasks only with make task-new PROJECT='sample' CONFIG='examples/factory.yaml' ROLE=dispatcher");
          expect(text).toContain('taskCreation: Create tasks only with make task-new');
          expect(context.taskCreation).toContain('PRIORITY=<configured-name>');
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
    expect(JSON.parse(startupContext(config, 'dispatcher', 'sample')).taskCreation).toBeNull();
    const defaults = loadConfig(targetExample);
    const coordinatorSource = startupContext(defaults, 'coordinator', 'alpha');
    expect(JSON.parse(coordinatorSource).profile).toMatchObject({ provider: 'claude', model: 'claude-opus-5-5' });
    expect(renderBriefing(coordinatorSource)).toContain('provider: claude · model: claude-opus-5-5');
    expect(JSON.parse(startupContext(defaults, 'implementer', 'alpha')).artifactGuidance)
      .toBe('Write issues, PRs, review comments, commits and docs in en.');
  });
  it('gives the coordinator a concrete queue discovery command and the native five-minute cadence', () => {
    const config = configuration();
    const context = JSON.parse(startupContext(config, 'coordinator', 'sample'));
    expect(context.queue.command).toBe("make board PROJECT='sample' CONFIG='examples/factory.yaml'");
    expect(context.next).toContain('make board');
    expect(context.coordinationPolicy.nativeScheduleIntervalMs).toBe(300000);
    expect(JSON.parse(startupContext(config, 'implementer', 'sample')).queue).toBeNull();
    delete config.projects.sample.githubReadiness;
    expect(JSON.parse(startupContext(config, 'coordinator', 'sample')).queue).toBeNull();
  });
  it('publishes supported role commands and scoped authority without ghost endpoints', () => {
    const config = configuration();
    for (const role of Object.keys(config.roles)) {
      const context = JSON.parse(startupContext(config, role, 'sample'));
      expect(JSON.stringify(context)).not.toContain('CONTRACT');
      expect(context.commands).toEqual(roleCommands(config, role));
      expect(context).not.toHaveProperty('tools');
      expect(context).not.toHaveProperty('stages');
      expect(context.project.root).toBe(process.cwd());
      expect(context.next).toContain('task-status');
    }
    const coordinator = JSON.parse(startupContext(config, 'coordinator', 'sample'));
    expect(coordinator.commands.some((c: {command:string}) => c.command==='make task-update')).toBe(false);
    expect(coordinator.commands.some((c: {command:string}) => c.command==='make task-decision')).toBe(false);
    expect(coordinator.deliveryAuthority.scope).toContain('GitHub');
    expect(coordinator.coordinationPolicy.events.join(' ')).not.toContain('production.overview');
    expect(coordinator.profile).toMatchObject({ provider: 'claude', model: 'claude-opus-5-5' });
    expect(JSON.parse(startupContext(config, 'implementer', 'sample')).profile.provider).toBe('codex');
    delete config.projects.sample.deliveryAuthority;
    delete config.projects.sample.githubReadiness;
    expect(JSON.parse(startupContext(config, 'reviewer', 'sample'))).toMatchObject({deliveryAuthority:{kind:'user'},prReadiness:null,coordinationPolicy:null});
    config.capacitySource={command:['capacity'],cwd:'/tmp',cacheFile:'/tmp/capacity'};
    expect(JSON.parse(startupContext(config,'observer','sample')).capacity.source).toBe('command');
  });
  it('shares execution schemas, rejects forbidden/inherited identities and keeps complete context in JSON', () => {
    const config = configuration();
    for (const role of ['missing','constructor']) {
      expect(()=>roleCommands(config,role)).toThrow('Unknown role');
      expect(()=>startupContext(config,role,'sample')).toThrow('Unknown role');
      expect(()=>startupContext(config,'reviewer',role)).toThrow('Unknown project');
    }
    expect(commandHelp(config,'coordinator','task-update','sample','examples/factory.yaml').schema).toHaveProperty('oneOf');
    expect(commandHelp(config,'reviewer','task-decision','sample','examples/factory.yaml').command).toContain('SESSION=<actual-T3-thread-id>');
    expect(()=>commandHelp(config,'reviewer','task-update','sample','examples/factory.yaml')).toThrow('unavailable');
    expect(()=>commandHelp(config,'reviewer','pr-status','sample','examples/factory.yaml')).toThrow('supports');
    config.projects.sample.context.product='я'.repeat(10000);
    expect(JSON.parse(startupContext(config,'reviewer','sample')).project.context.product).toBe(config.projects.sample.context.product);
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
    const args=['--config','examples/factory.yaml','--role','reviewer','--project','sample'];
    runCli(['--format', 'json', ...args,'briefing'],write);expect(JSON.parse(output.pop()!).role).toBe('reviewer');
    runCli(['--format', 'json', ...args,'command-help','task-decision'],write);expect(JSON.parse(output.pop()!).schema).toBeDefined();
    expect(()=>runCli(['--format', 'json', '--config','examples/factory.yaml','--role','reviewer','--project','missing','command-help','task-decision'],write)).toThrow('Unknown project');
    expect(()=>commandHelp(configuration(),'reviewer','task-decision','missing','config.yaml')).toThrow('Unknown project');
    const handoff=JSON.parse(startupContext(configuration(),'reviewer','sample','alternate config.yaml'));
    expect(handoff.next).toContain("PROJECT='sample' CONFIG='alternate config.yaml'");
    expect(handoff.prReadiness.start).toContain("PROJECT='sample' CONFIG='alternate config.yaml'");
    expect(commandHelp(configuration(),'reviewer','task-decision','sample','alternate config.yaml').command).toContain("PROJECT='sample' CONFIG='alternate config.yaml'");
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
    const text=execFileSync('make',['--no-print-directory','briefing','FORMAT=json','ROLE=implementer','PROJECT=sample'],{encoding:'utf8', timeout: 30000});
    expect(JSON.parse(text).commands).toContainEqual(expect.objectContaining({command:'make task-start'}));
    expect(()=>execFileSync('make',['--no-print-directory','briefing','FORMAT=json','ROLE=','PROJECT=sample'],{stdio:'pipe', timeout: 30000})).toThrow();
    expect(()=>execFileSync('make',['--no-print-directory','briefing','FORMAT=json','ROLE=reviewer','PROJECT='],{stdio:'pipe', timeout: 30000})).toThrow();
  }, 60000);
  it('keeps each selected target in executable bootstrap and command-help handoffs', () => {
    for (const project of ['alpha', 'beta']) {
      const config = targetExample;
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
        const bootstrap = JSON.parse(startupContext(loadConfig(targetExample), 'implementer', project, targetExample));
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
  process.argv = ['node','src/main.ts','--format','json','--config','examples/factory.yaml','--role','observer','--project','sample','briefing'];
  const write = vi.spyOn(process.stdout,'write').mockReturnValue(true);
  try { await import('../src/main.js'); expect(JSON.parse(String(write.mock.calls[0][0])).role).toBe('observer'); }
  finally { process.argv=previous;write.mockRestore(); }
});


it('renders briefing with large context pointers without inheriting the JSON bootstrap budget', async () => {
  const temp = temporaryDirectory('long-briefing-');
  try {
    const config = configuration();
    config.projects.sample.root = temp.path;
    const segment = 'context-pointer'.repeat(8);
    config.projects.sample.context = { product: Array(4).fill(segment).join('/') + '/entry.md' };
    mkdirSync(join(temp.path, Array(4).fill(segment).join('/')), { recursive: true });
    writeFileSync(join(temp.path, config.projects.sample.context.product), 'Context');
    const path = join(temp.path, 'config.yaml');
    writeFileSync(path, (await import('yaml')).stringify(config));
    const output: string[] = [];
    runCli(['--config', path, '--role', 'implementer', '--project', 'sample', 'briefing'], value => output.push(value));
    expect(output[0]).toContain('context.product: ' + config.projects.sample.context.product.slice(0, 300) + '… (full: FORMAT=json)');
    expect(output[0]).toContain('commands: make task-result');
    expect(output[0].trim().split('\n').at(-1)).toMatch(/^next:/);
    runCli(['--config', path, '--role', 'implementer', '--project', 'sample', '--format', 'json', 'briefing'], value => output.push(value));
    expect(JSON.parse(output[1]).project.context.product).toBe(config.projects.sample.context.product);
  } finally { temp.remove(); }
});

it('briefs sample and notetaker implementers on one project-neutral local and exact-SHA CI check', () => {
  const config = configuration();
  config.projects.notetaker = { ...config.projects.sample, root: '/projects/notetaker' };
  for (const project of ['sample', 'notetaker']) {
    const source = startupContext(config, 'implementer', project);
    const context = JSON.parse(source);
    expect(context.validation.local).toBe('Run make check in the project root locally before pushing; CI runs the same make check on the exact SHA. Report the local result for that SHA.');
    expect(context.validation.failure).toBe('Read ci-status brief, fix, run make check in the project root and push.');
    expect(context.validation.ci).toContain('dispatch once per ci-status hint');
    expect(context.validation.ci).toContain('Exact-SHA CI must pass make check');
    const text = renderBriefing(source);
    for (const field of ['local', 'failure']) {
      expect(text).toContain(`validation.${field}: ${context.validation[field]}`);
      expect(context.validation[field]).not.toMatch(/Vitest|TypeScript|typecheck|lint|merge.base/i);
    }
  }
});

it('shows every configured launch profile only to the coordinator in text and JSON', () => {
  const config = configuration();
  const source = startupContext(config, 'coordinator', 'sample');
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
  expect(JSON.parse(startupContext(config, 'implementer', 'sample')).launch).toBeNull();
});

it('preserves literal Make commands in nested profile and launch options', () => {
  const config = configuration();
  const options = { prompt: 'make review', nested: { args: ['make task-status', 'make decide'] } };
  for (const profile of Object.values(config.profiles)) profile.options = options;
  for (const role of ['coordinator', 'implementer']) {
    const context = JSON.parse(startupContext(config, role, 'sample'));
    expect(context.profile.options).toEqual(options);
    if (role === 'coordinator') {
      for (const launch of context.launch) expect(launch.options).toEqual(options);
    }
    expect(context.next).toContain("PROJECT='sample'");
  }
});

it('keeps coordinator guidance available when the project has no GitHub contract', () => {
  const temp = temporaryDirectory('offline-briefing-');
  try {
    const config = configuration();
    delete config.projects.sample.githubReadiness;
    const path = join(temp.path, 'config.json');
    writeFileSync(path, JSON.stringify(config));
    const output: string[] = [];
    runCli(['briefing', '--config', path, '--project', 'sample', '--role', 'coordinator', '--format', 'json'], value => output.push(value));
    expect(JSON.parse(output[0]).board).toBeUndefined();
  } finally { temp.remove(); }
});


it('explains command-owned headers and body-only NOTES in decision briefing and help', () => {
  const config = configuration();
  const instructions = [
    'The command writes the header <marker>: <VERDICT> @ <sha> and the request marker.',
    'Write only the body in NOTES: findings / Checked / For a human, as required; do not repeat the header or request marker.',
  ];
  for (const role of ['reviewer', 'acceptor']) {
    const source = startupContext(config, role, 'sample');
    for (const output of [source, renderBriefing(source)]) {
      for (const instruction of instructions) expect(output).toContain(instruction);
    }
    for (const command of role === 'reviewer' ? ['review', 'decide'] : ['decide']) {
      const help = commandHelp(config, role, command, 'sample', 'examples/factory.yaml');
      expect(help.command).toContain(`make ${command} PROJECT=id ROLE=id SESSION=actual-thread-id`);
      expect(help.command).toContain('NOTES=path');
      for (const format of ['text', 'json']) {
        const output: string[] = [];
        runCli(['--config', 'examples/factory.yaml', '--project', 'sample', '--role', role, '--format', format, 'command-help', command], value => output.push(value));
        for (const instruction of instructions) {
          expect(output.join('')).toContain(instruction);
          expect(renderHelp(help)).toContain(instruction);
        }
      }
    }
  }
  for (const command of ['review', 'decide']) {
    expect(() => commandHelp(config, 'implementer', command, 'sample', 'examples/factory.yaml')).toThrow('Command unavailable');
  }
  expect(JSON.parse(startupContext(config, 'implementer', 'sample')).decisionGuidance).toBeNull();
});

it('directs every specialist to download and inspect task-status attachments immediately', () => {
  const config = configuration();
  for (const role of ['implementer', 'reviewer', 'acceptor']) {
    const source = startupContext(config, role, 'sample');
    expect(source).toContain('ATTACHMENTS=<your-worktree>/.state/attachments');
    expect(renderBriefing(source)).toContain('look at the images');
  }
});

it('validates optional reserved context paths and briefs entry, directory, then named files', () => {
  const temp = temporaryDirectory('project-context-');
  try {
    mkdirSync(join(temp.path, 'docs'));
    writeFileSync(join(temp.path, 'docs/start.md'), 'Contents are not inlined');
    const config = configuration();
    config.projects.sample.root = '.';
    const combinations: Record<string, string>[] = [
      {}, { entry: 'docs/start.md' }, { directory: 'docs' },
      { product: 'docs/start.md' },
      { product: 'docs/start.md', directory: 'docs', entry: 'docs/start.md' },
    ];
    for (const context of combinations) {
      config.projects.sample.context = context;
      const parsed = parseConfig(config, temp.path);
      expect(parsed.projects.sample.root).toBe(temp.path);
      const source = startupContext(parsed, 'implementer', 'sample');
      const expected = ['entry', 'directory', 'product'].filter(key => key in context);
      expect(Object.keys(JSON.parse(source).project.context)).toEqual(expected);
      const text = renderBriefing(source);
      expect(text.split('\n').filter(line => line.startsWith('context.')).map(line => line.split(':')[0])).toEqual(expected.map(key => `context.${key}`));
      if ('entry' in context) expect(text).toContain('context.entry: docs/start.md (read first)');
      if ('directory' in context) expect(text).toContain('context.directory: docs (further context on demand)');
      expect(text).not.toContain('Contents are not inlined');
    }
    for (const [key, path, kind] of [
      ['entry', 'absent', 'file'], ['directory', 'absent', 'directory'], ['product', 'absent', 'file'],
      ['entry', 'docs', 'file'], ['directory', 'docs/start.md', 'directory'], ['product', 'docs', 'file'],
      ['entry', 'missing\nfile', 'file'], ['entry', 'x'.repeat(300), 'file'],
    ]) {
      config.projects.sample.context = { [key]: path };
      expect(() => parseConfig(config, temp.path)).toThrow(`Invalid context.${key}: expected existing ${kind}`);
    }
    config.projects.sample.root = temp.path;
    const path = join(temp.path, 'config.json');
    writeFileSync(path, JSON.stringify(config));
    try {
      execFileSync('node', ['--import', 'tsx', 'src/main.ts', '--config', path, '--project', 'sample', '--role', 'implementer', 'briefing'], { stdio: 'pipe' });
      throw new Error('Expected refusal');
    } catch (error) {
      const failure = error as { status: number; stderr: Buffer; stdout: Buffer };
      expect(failure.status).toBe(2);
      expect(failure.stdout.toString()).toBe('');
      expect(failure.stderr.toString().split('\n').filter(line => line.startsWith('refused:'))).toHaveLength(1);
      expect(failure.stderr.toString()).not.toContain(' at parseConfig');
    }
  } finally { temp.remove(); }
});
