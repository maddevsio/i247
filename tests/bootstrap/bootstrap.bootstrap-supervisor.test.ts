import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { supervisorGuidance } from '../../src/config/supervisor-guidance.js';
import { expect, it } from 'vitest';
import { startupContext } from '../../src/bootstrap/bootstrap.js';
import { parseConfig } from '../../src/config/config.js';
import { renderBriefingDetails as renderBriefing } from '../../src/bootstrap/render-briefing.js';
import { configuration } from '../fixtures/config-fixture.js';

it('routes coordinator blocking questions to the configured supervisor in JSON and text', () => {
  const config = configuration();
  config.projects.example.supervisor = { threadId: ' supervisor-role-thread ' };
  config.projects.example.deliveryAuthority!.threadId = 'different-product-owner';
  config.roles.dispatcher = config.roles.coordinator;
  config.topology.coordinator = 'dispatcher';
  const parsed = parseConfig(config);
  expect(parsed.projects.example.supervisor).toEqual({ threadId: 'supervisor-role-thread' });
  const source = startupContext(parsed, 'dispatcher', 'example');
  const context = JSON.parse(source);
  expect(context.communication).toBe('Send blocking questions to the supervisor role via t3_thread_send, threadId: supervisor-role-thread.');
  expect(context.coordinationPolicy).not.toHaveProperty('toolCancellation');
  expect(context.validation).not.toHaveProperty('toolCancellation');
  expect(context.coordinationPolicy.intervention).toContain('Honor direct user intervention, including pause/stop.');
  const text = renderBriefing(source);
  expect(text).toContain(`communication: ${context.communication}`);
  expect(text).toContain(`communication_workaround: ${context.communicationWorkaround}`);
  const worker = JSON.parse(startupContext(parsed, 'implementer', 'example'));
  expect(worker.communication).toContain('Questions go to your dispatcher');
  expect(worker.communication).toContain('Unassigned just after launch is normal: assignment may still be in flight; end your turn and recheck task-status on the assignment event; ask only if still unassigned after the launch window.');
  expect(renderBriefing(JSON.stringify(worker))).toContain(worker.communication);
  expect(worker.validation.toolCancellation).toBeUndefined();
});

it('keeps missing channels explicit and project-specific without falling back to delivery authority', () => {
  const config = configuration();
  delete config.projects.example.supervisor;
  const parsed = parseConfig(config);
  const source = startupContext(parsed, 'coordinator', 'example');
  const context = JSON.parse(source);
  expect(context.communication).toContain('Supervisor channel is not configured.');
  expect(context.communication).toContain('never guess a thread');
  expect(context.communication).not.toContain(config.projects.example.deliveryAuthority!.threadId);
  expect(renderBriefing(source)).toContain(context.communication);
  config.projects.other = { ...config.projects.example, supervisor: { threadId: 'other-supervisor' } };
  expect(JSON.parse(startupContext(parseConfig(config), 'coordinator', 'other')).communication).toContain('other-supervisor');
  expect(JSON.parse(startupContext(parseConfig(config), 'coordinator', 'example')).communication).not.toContain('other-supervisor');
});

it.each([null, { threadId: '' }, { threadId: '   ' }, { threadId: 42 }, { threadId: 'valid', unknown: true }])('rejects invalid supervisor channel %j', supervisor => {
  const config = configuration();
  const projects = { ...config.projects, example: { ...config.projects.example, supervisor } };
  expect(() => parseConfig({ ...config, projects })).toThrow();
});

it('starts a supervisor from rendered guidance without worker validation', () => {
  const config = configuration();
  config.projects.example.ci.localCheck = 'quick';
  delete config.projects.example.supervision;
  const source = startupContext(config, 'supervisor', 'example');
  const context = JSON.parse(source);
  const text = renderBriefing(source);
  for (const phrase of [
    'Read i247 briefing --role supervisor, then i247 handover read',
    'i247 handover record', 'Successor reads briefing, then i247 handover read',
    'On each T3 supervision tick', 'CI/review/acceptance blockers',
    'open → fixing → verifying → closed', 'i247 finding',
    'On owner stop', 'safe points', 'disable coordinator and supervision ticks',
    'On owner resume', 're-enable the existing T3 ticks', 'wake the coordinator',
    'main checkout is read-only', 'i247 adr list/show/new/check',
    'at least daily', 'after changes to briefing, AGENTS.md, worker protocol or config presentation',
    'replace it with a fresh coordinator or start a second one on a small task',
    'i247 sense --sensor startup-friction --role supervisor', 'resulting fixes on its task issue',
    'Whoever trips a gate fixes it', 'backlog are supervisor decisions',
    ..."External user timers run periodic load checks|T3 ticks are self-reminders and wake-ups|i247 schedule run|coordinator turn rate since the previous load check|conflict hotspots and top files|git show --remerge-diff --name-only|last day's merges|CI step times from the latest green main run|slowest test files|Record the result through i247 handover record|append saturation facts to the current project finding|send the owner one reminder line".split('|'),
    ...'When owner decisions or the process change|supervisor may change the coordinator tick and its own supervision tick|prompt, interval, on/off|through T3 schedule_task|Keep the coordinator tick consistent with the briefing|record every tick change through i247 handover record'.split('|'),
  ]) expect(text).toContain(phrase);
  for (const instruction of [...Object.values(context.supervision.loadCheck), ...Object.values(context.supervision.control)] as string[]) {
    expect(text.split(instruction)).toHaveLength(2);
  }
  for (const instruction of [...Object.values(context.supervision.closedLoop), ...Object.values(context.supervision.findings)] as string[]) {
    expect(text.split(instruction)).toHaveLength(2);
  }
  expect(JSON.stringify(context.supervision)).not.toContain('#147');
  expect(text).not.toContain('#147');
  expect(context.supervision.closedLoop.effect).toMatch(/sent.*consumed.*effective/);
  expect(context.supervision.closedLoop.report).toMatch(/immediate.*systemic.*warranted/);
  expect(context.supervision.startup.tick).toMatch(/reuse a fresh board.*instead of repeating a full-board pass.*even while the owner is busy/);
  expect(context.supervision.findings.discovery).toMatch(/configured board and finding inventory/);
  expect(context.supervision.findings.lifecycle).toMatch(/24-hour.*Legacy.*do not change closure code/);
  expect(context.validation).toEqual({ identity: expect.stringContaining('--role supervisor') });
  for (const phrase of ['make quick', 'ci-status --sha', 'validation.attachments', 'no decision authoring command']) {
    expect(text).not.toContain(phrase);
  }
  expect(context.supervision.maxActiveImplementers).toBe(4);
  expect(context.supervision.featureFreeze).toContain('unknown');
  config.projects.example.supervision = {};
  expect(JSON.parse(startupContext(config, 'supervisor', 'example')).supervision).toMatchObject({
    maxActiveImplementers: 4, featureFreeze: expect.stringContaining('unknown'),
  });
});

it('renders owner policy values from config independently for each project', () => {
  const config = configuration();
  config.projects.other = { ...config.projects.example, tasks: { ...config.projects.example.tasks, maxActive: 7 }, supervision: { featureFreeze: true } };
  config.projects.example.tasks.maxActive = 2;
  config.projects.example.supervision = { featureFreeze: false };
  const parsed = parseConfig(config);
  for (const [project, cap, freeze] of [['example', 2, false], ['other', 7, true]] as const) {
    const source = startupContext(parsed, 'supervisor', project);
    const context = JSON.parse(source);
    expect(context.supervision).toMatchObject({ maxActiveImplementers: cap, featureFreeze: freeze });
    const text = renderBriefing(source);
    expect(text).toContain(`supervision.maxActiveImplementers: ${cap}`);
    expect(text).toContain(`supervision.featureFreeze: ${freeze}`);
  }
});

it.each([{ maxActiveImplementers: 0 }, { maxActiveImplementers: 1.5 }, { featureFreeze: 'yes' }, { unknown: true }])('rejects invalid supervision policy %j', supervision => {
  const config = configuration();
  expect(() => parseConfig({ ...config, projects: { example: { ...config.projects.example, supervision } } })).toThrow();
});

it('uses the canonical role guidance and existing configured context paths', () => {
  const config = configuration();
  const context = JSON.parse(startupContext(config, 'supervisor', 'example'));
  expect(context.supervision).toMatchObject(supervisorGuidance);
  for (const path of Object.values(context.project.context) as string[]) {
    expect(existsSync(resolve(config.projects.example.root, path))).toBe(true);
  }
  expect(context.project.context.reference).toBe('docs/interfaces.md');
  expect(renderBriefing(JSON.stringify(context))).not.toContain('docs/reference/commands.md');
});
