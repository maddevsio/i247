import { resolve } from 'node:path';
import { renameRoles } from '../fixtures/role-capability-fixture.js';
import { expect, it } from 'vitest';
import { z } from 'zod';
import { parseConfig } from '../../src/config/config.js';
import { authorize } from '../../src/config/authorization.js';
import { readStartupBriefing, startupContext } from '../../src/bootstrap/bootstrap.js';
import { commandHelp, roleCommands } from '../../src/cli/command-catalog.js';
import { readTrackedConfig as loadConfig } from '../../src/config/tracked-config.js';
import { renderBriefingDetails as renderBriefing, renderBriefingSection } from '../../src/bootstrap/render-briefing.js';
import { callTool, createGithubTools } from '../../src/tools/tools.js';
import { testBootstrapTargets } from '../fixtures/bootstrap-fixture.js';
import { actors, configuration } from '../fixtures/fixture.js';

const validationFieldsSchema = z.record(z.string(), z.string());

it('shows configured artifact language to every role in JSON and text, and routes the configured coordinator to the template', () => {
  const config = configuration();
  renameRoles(config, { coordinator: 'dispatcher' });
  for (const language of ['en', 'ru']) {
    config.language = language;
    for (const role of Object.keys(config.roles)) {
      const source = startupContext(config, role, 'example');
      const context = readStartupBriefing(source);
      const instruction = `Write issues, PRs, review comments, commits and docs in ${language}.`;
      expect(context.runtime).toMatch(/^i247 /);
      expect(context.project.language).toBe(language);
      expect(context.artifactGuidance).toBe(instruction);
      const text = renderBriefing(source);
      expect(text).toContain(`language: ${language}`);
      expect(text).toContain(instruction);
      if (['dispatcher', 'supervisor'].includes(role)) {
        expect(context.taskCreation).toContain(`task-new --role ${role}`);
        expect(text).toContain('taskCreation: Create tasks only with ');
        expect(context.taskCreation).toContain('--priority <configured-name>');
        expect(context.commands).toContainEqual(expect.objectContaining({ command: 'i247 task-new' }));
        expect(context.taskTemplate).toBe('https://github.com/maddevsio/i247/blob/main/.github/ISSUE_TEMPLATE/task.md');
        expect(text).toContain('taskTemplate: https://github.com/maddevsio/i247/blob/main/.github/ISSUE_TEMPLATE/task.md');
      } else {
        expect(context.taskCreation).toBeNull();
        expect(text).not.toContain('taskCreation:');
        expect(context.commands).not.toContainEqual(expect.objectContaining({ command: 'i247 task-new' }));
        expect(context.taskTemplate).toBeNull();
        expect(text).not.toContain('taskTemplate:');
      }
    }
  }
  config.roles.dispatcher.permissions = [];
  expect(readStartupBriefing(startupContext(config, 'dispatcher', 'example')).taskCreation).toBeNull();
  const defaults = loadConfig(testBootstrapTargets().path);
  const coordinatorSource = startupContext(defaults, 'coordinator', 'alpha');
  expect(readStartupBriefing(coordinatorSource).profile).toMatchObject({ provider: 'claude', model: 'claude-opus-5-5' });
  expect(JSON.parse(renderBriefingSection(coordinatorSource, 'profile'))).toMatchObject({ provider: 'claude', model: 'claude-opus-5-5' });
  expect(readStartupBriefing(startupContext(defaults, 'implementer', 'alpha')) as unknown).toHaveProperty('artifactGuidance', 'Write issues, PRs, review comments, commits and docs in en.');
});

it('gives the coordinator a concrete queue discovery command and the native five-minute cadence', () => {
  const config = configuration();
  const context = readStartupBriefing(startupContext(config, 'coordinator', 'example'));
  expect(context.queue?.command).toBe('i247 board');
  expect(context.next).toContain("i247 board");
  expect(context.coordinationPolicy?.nativeScheduleIntervalMs).toBe(300000);
  expect(readStartupBriefing(startupContext(config, 'implementer', 'example')).queue).toBeNull();
  delete config.githubReadiness;
  expect(readStartupBriefing(startupContext(config, 'coordinator', 'example')).queue).toBeNull();
});

it('publishes supported role commands and scoped authority without ghost endpoints', () => {
  const config = configuration();
  for (const role of Object.keys(config.roles)) {
    const context = readStartupBriefing(startupContext(config, role, 'example'));
    expect(JSON.stringify(context)).not.toContain('CONTRACT');
    expect(context.commands).toEqual(roleCommands(config, role).filter(c => !context.decisionGuidance || !['i247 review', 'i247 decide'].includes(c.command) || c.command === `i247 ${role === 'reviewer' ? 'review' : 'decide'}`));
    expect(context).not.toHaveProperty('tools');
    expect(context).not.toHaveProperty('stages');
    expect(context.project.root).toBe(process.cwd());
    expect(context.next).toContain(role === 'supervisor' ? 'discuss product/technical questions with the owner' : 'task-status');
  }
  const coordinator = readStartupBriefing(startupContext(config, 'coordinator', 'example'));
  expect(coordinator.commands.some((c: {command:string}) => c.command==='i247 task-update')).toBe(true);
  expect(coordinator.commands.some((c: {command:string}) => c.command==='i247 task-decision')).toBe(false);
  expect(coordinator.deliveryAuthority).toHaveProperty('scope', expect.stringContaining('GitHub'));
  expect(coordinator.coordinationPolicy?.events.join(' ')).not.toContain('production.overview');
  expect(coordinator.profile).toMatchObject({ provider: 'claude', model: 'claude-opus-5-5' });
  expect(readStartupBriefing(startupContext(config, 'implementer', 'example')) as unknown).toHaveProperty(['profile', 'provider'], 'codex');
  delete config.deliveryAuthority;
  delete config.githubReadiness;
  expect(readStartupBriefing(startupContext(config, 'reviewer', 'example'))).toMatchObject({deliveryAuthority:{kind:'user'},prReadiness:null,coordinationPolicy:null});
  config.capacitySource={command:['capacity'],cwd:'/tmp',cacheFile:'/tmp/capacity'};
  expect(readStartupBriefing(startupContext(config,'coordinator','example')) as unknown).toHaveProperty(['capacity', 'source'], 'command');
});

it('shares execution schemas, rejects forbidden/inherited identities and keeps complete context in JSON', () => {
  const config = configuration();
  for (const role of ['missing','constructor']) {
    expect(()=>roleCommands(config,role)).toThrow('Unknown role');
    expect(()=>startupContext(config,role,'example')).toThrow('Unknown role');
    expect(()=>startupContext(config,'reviewer',role)).toThrow('Unknown project');
  }
  expect(commandHelp(config,'coordinator','task-update','example','i247.yaml').schema).toHaveProperty('input');
  expect(commandHelp(config,'reviewer','task-decision','example','i247.yaml').command).toContain('--session <actual-T3-thread-id>');
  expect(()=>commandHelp(config,'reviewer','task-update','example','i247.yaml')).toThrow('unavailable');
  expect(commandHelp(config,'reviewer','pr-status','example','i247.yaml').schema).toHaveProperty('input');
  const inventoryHelp = commandHelp(config, 'reviewer', 'github-inventory', 'example', 'i247.yaml');
  expect(inventoryHelp.command).toBe(`i247 github-inventory --config '${resolve('i247.yaml')}' --input request.json`);
  config.context.product='я'.repeat(10000);
  expect(readStartupBriefing(startupContext(config,'reviewer','example')) as unknown).toHaveProperty(['project', 'context', 'product'], config.context.product);
  expect(()=>authorize(config,{role:'constructor',sessionId:'x'},'github.update')).toThrow('Forbidden');
  expect(()=>authorize(config,{role:'coordinator',sessionId:' '},'github.update')).toThrow('Forbidden');
  expect(()=>authorize(config,actors.reviewer,'github.update')).toThrow('Forbidden');
  expect(()=>createGithubTools(config,{role:'constructor',sessionId:'x'})).toThrow('Unknown role');
  expect(()=>createGithubTools(config,{role:'reviewer',sessionId:' '})).toThrow('empty session');
  expect(()=>callTool(createGithubTools(config,actors.reviewer),'github.update',{})).toThrow('unavailable');
});

it('briefs example and notetaker implementers on one project-neutral local and exact-SHA CI check', () => {
  const config = configuration();
  Object.assign(config, { ...config, root: '/projects/notetaker' });
  for (const project of ['example', 'notetaker']) {
    const source = startupContext({ ...config, id: project }, 'implementer', project);
    const context = readStartupBriefing(source);
    const validation = validationFieldsSchema.parse(context.validation);
    expect(validation.local).toContain('Run make check in the project root locally before pushing. Report the local result for that SHA.');
    expect(validation.failure).toBe('Read ci-status brief, fix, run make check in the project root and push.');
    expect(context.policies.join(' ')).toContain('dispatch once if suggested before waiting');
    expect(validation.local).toContain("Exact-SHA CI must pass the project's configured gate");
    expect(validation.acEvidence).toContain('[gates] CI green; independent review; product acceptance');
    expect(validation.acEvidence).toContain('keep post-landing live work unmarked');
    const text = renderBriefing(source);
    for (const field of ['local', 'failure', 'acEvidence']) {
      expect(text).toContain(`validation.${field}: ${validation[field]}`);
      expect(validation[field]).not.toMatch(/Vitest|TypeScript|typecheck|lint|merge.base/i);
    }
  }
});

it('shows graph-owned delegate profiles to the coordinating parent in text and JSON', () => {
  const config = configuration();
  const source = startupContext(config, 'coordinator', 'example');
  const launch = readStartupBriefing(source).launch;
  const rendered = renderBriefing(source);
  expect(launch).toHaveLength(3);
  expect(launch.map((row: { role: string }) => row.role)).not.toContain('supervisor');
  for (const [role, profile, effort] of [
    ['implementer', 'default', 'high'],
    ['reviewer', 'decision', 'medium'],
    ['acceptor', 'decision', 'medium'],
  ]) {
    expect(launch).toContainEqual({ role, profile, provider: 'codex', model: 'gpt-6.1-sol', effort, placement: 'delegate', parent: 'coordinator', hostTool: 'delegate_task' });
    expect(rendered).toContain(`launch: role: ${role} · profile: ${profile} · provider: codex · model: gpt-6.1-sol · effort: ${effort}`);
  }
  expect(readStartupBriefing(startupContext(config, 'implementer', 'example')) as unknown).toHaveProperty('launch', []);
});

it('preserves literal Make commands in nested profile and launch options', () => {
  const config = configuration();
  const options = { prompt: 'i247 review', nested: { args: ['i247 task-status', 'i247 decide'] } };
  for (const profile of Object.values(config.profiles)) profile.options = options;
  for (const role of ['coordinator', 'implementer']) {
    const context = readStartupBriefing(startupContext(config, role, 'example'));
    expect(context.profile.options).toEqual(options);
    if (role === 'coordinator') {
      for (const launch of context.launch) expect(launch.options).toEqual(options);
    }
    expect(context.next).toContain("i247 ");
  }
});

it.each(['factory', 'two-target'])('configures an independent supervisor profile in %s', name => {
  const config = loadConfig(name === 'factory' ? 'tests/fixtures/factory.yaml' : testBootstrapTargets().path);
  expect(config.roles.supervisor.profile).toBe('supervisor');
  expect(config.profiles.supervisor).toEqual({ provider: 'claude', model: 'claude-opus-5-5', effort: 'medium' });
  const project = [config.id][0];
  const source = startupContext(config, 'supervisor', project);
  const context = readStartupBriefing(source);
  const commands = context.commands.map((c: { command: string }) => c.command);
  for (const name of ['board', 'capacity', 'task-new', 'task-edit', 'finding']) expect(commands).toContain(`i247 ${name}`);
  for (const name of ['deliver', 'deliver-queue', 'task-assign', 'task-start', 'review', 'decide']) expect(commands).not.toContain(`i247 ${name}`);
  for (const output of [source, renderBriefing(source)]) {
    for (const phrase of ['Owner (human)', 'Supervisor (supervising agent)', 'product/technical questions', 'scope and priority decisions within delegated authority', 'file tasks and findings', 'curate ADRs', 'relay owner decisions', 'Do not merge PRs, launch specialists past the coordinator or do routine coordinator work']) expect(output).toContain(phrase);
    expect(output).not.toContain('never ask the user');
  }
});

it('requires a stable delegate clientRequestId matching the full assignment alias in JSON and text briefing', () => {
  const source = startupContext(configuration(), 'coordinator', 'example');
  const guidance = readStartupBriefing(source).threadTitles;
  expect(guidance).toContain('--issue N --next-alias <role>');
  expect(guidance.indexOf('task-status')).toBeLessThan(guidance.indexOf('delegate_task'));
  expect(guidance.indexOf('delegate_task')).toBeLessThan(guidance.indexOf('task-assign'));
  expect(guidance).toContain('reuse it unchanged on retry');
  expect(renderBriefing(source)).toContain('--issue N --next-alias <role>');
});

it('describes workflow-owned roles without offering legacy coordinator launches', () => {
  const config = configuration();
  config.t3 = { environmentId: 'environment', management: {
    ref: 'i247-management', params: { project: 'project', issue: 878 },
  } };
  const topology = { entrypoint: config.topology.entrypoint };
  const managed = parseConfig({ ...config, topology });
  expect(managed.topology).toEqual(config.topology);
  expect(() => parseConfig({ ...config, topology, t3: undefined })).toThrow('Legacy execution requires explicit actor placement');
  for (const role of ['supervisor', 'coordinator', 'implementer', 'reviewer', 'acceptor']) {
    const source = startupContext(managed, role, config.id, undefined, undefined, false);
    const briefing = readStartupBriefing(source);
    expect(briefing.launch).toEqual([]);
    expect(briefing.coordinationPolicy).toBeNull();
    expect(briefing.queue).toBeNull();
    expect(briefing.threadTitles).toContain('task workflow opens and binds');
    expect(briefing.next).toContain('wait for the workflow instruction');
    expect(renderBriefing(source)).not.toMatch(/delegate_task|t3_thread_launch|Dispatch all ready|have the coordinator launch/);
  }
  expect(config.topology.actors.implementer).toMatchObject({ placement: 'delegate', parent: 'coordinator' });
});

it('withholds legacy dispatch guidance from roles that also implement or decide', () => {
  const config = configuration();
  config.roles.coordinator.permissions.push('work.submit');
  expect(readStartupBriefing(startupContext(config, 'coordinator', config.id)).coordinationPolicy).toBeNull();
  config.roles.reviewer.permissions.push('task.assign');
  const reviewer = readStartupBriefing(startupContext(config, 'reviewer', config.id));
  expect(reviewer.decisionGuidance).not.toBeNull();
  expect(reviewer.coordinationPolicy).toBeNull();
});
