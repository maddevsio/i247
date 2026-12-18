import { readTrackedConfig } from '../../src/config/tracked-config.js';
import { renameRoles } from '../fixtures/role-capability-fixture.js';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { supervisorGuidance } from '../../src/config/supervisor-guidance.js';
import { expect, it } from 'vitest';
import { readStartupBriefing, startupContext } from '../../src/bootstrap/bootstrap.js';
import { parseConfig } from '../../src/config/config.js';
import { renderBriefingDetails as renderBriefing } from '../../src/bootstrap/render-briefing.js';
import { configuration } from '../fixtures/config-fixture.js';

it('routes coordinator blocking questions to the configured supervisor in JSON and text', () => {
  const config = configuration();
  config.workflow = readTrackedConfig('i247.bootstrap.yaml').workflow;
  config.supervisor = { threadId: ' supervisor-role-thread ' };
  config.deliveryAuthority!.threadId = 'different-product-owner';
  renameRoles(config, { coordinator: 'dispatcher' });
  const parsed = parseConfig(config);
  expect(parsed.supervisor).toEqual({ threadId: 'supervisor-role-thread' });
  const source = startupContext(parsed, 'dispatcher', 'example');
  const context = readStartupBriefing(source);
  expect(context.communication).toBe('Send blocking questions to the supervisor role via t3_thread_send, threadId: supervisor-role-thread.');
  expect(context.coordinationPolicy).not.toHaveProperty('toolCancellation');
  expect(context.validation).not.toHaveProperty('toolCancellation');
  expect(context.coordinationPolicy?.intervention).toContain('Honor direct user intervention, including pause/stop.');
  const text = renderBriefing(source);
  expect(text).toContain(`communication: ${context.communication}`);
  expect(text).toContain(`communication_workaround: ${context.communicationWorkaround}`);
  const worker = readStartupBriefing(startupContext(parsed, 'implementer', 'example'));
  expect(worker.communication).toContain('Questions go to your dispatcher');
  expect(worker.communication).toContain('Unassigned just after launch is normal: assignment may still be in flight; end your turn and recheck task-status on the assignment event; ask only if still unassigned after the launch window.');
  expect(renderBriefing(JSON.stringify(worker))).toContain(worker.communication);
  expect(worker.validation).not.toHaveProperty('toolCancellation');
});

it('keeps missing channels explicit and project-specific without falling back to delivery authority', () => {
  const config = configuration();
  delete config.supervisor;
  const parsed = parseConfig(config);
  const source = startupContext(parsed, 'coordinator', 'example');
  const context = readStartupBriefing(source);
  expect(context.communication).toContain('Observe an existing thread');
  expect(context.communication).toContain('state bind --key supervision');
  expect(context.communication).not.toContain(config.deliveryAuthority!.threadId);
  expect(renderBriefing(source)).toContain(context.communication);
  const other = parseConfig({ ...config, id: 'other', supervisor: { threadId: 'other-supervisor' } });
  expect(readStartupBriefing(startupContext(other, 'coordinator', 'other')).communication).toContain('other-supervisor');
  expect(readStartupBriefing(startupContext(parseConfig(config), 'coordinator', 'example')).communication).not.toContain('other-supervisor');
});

it.each([null, { threadId: '' }, { threadId: '   ' }, { threadId: 42 }, { threadId: 'valid', unknown: true }])('rejects invalid supervisor channel %j', supervisor => {
  const config = configuration();
  const desired = { ...config, supervisor };
  expect(() => parseConfig(desired)).toThrow();
});

it('starts a supervisor from rendered guidance without worker validation', () => {
  const config = configuration();
  config.ci.localCheck = 'quick';
  delete config.supervision;
  const source = startupContext(config, 'supervisor', 'example');
  const context = readStartupBriefing(source);
  const { supervision } = context;
  if (!supervision) throw new Error('Expected supervisor guidance');
  const text = renderBriefing(source);
  for (const phrase of [
    'Read i247 briefing --role supervisor --section startup on first start, then i247 handover read',
    'i247 handover record', 'Successor reads briefing, then i247 handover read',
    'On each supervision tick', 'CI/review/acceptance blockers',
    'open → fixing → verifying → closed', 'i247 finding',
    'On owner stop', 'safe points', 'Disable ordinary configured schedules',
    'On owner resume', 'never blindly re-enable ticks or revive stopped workers',
    'main checkout is read-only', 'i247 adr list/show/new/check',
    'Whoever trips a gate fixes it', 'backlog are supervisor decisions',
    ..."Configured i247 sensor schedules deliver periodic load digests|configured native schedules own model wake-ups|i247 schedule run|coordinator turn rate since the previous load check|conflict hotspots and top files|git show --remerge-diff --name-only|last day's merges|CI step times from the latest green main run|slowest test files|Record the result through i247 handover record|append saturation facts to the current project finding|send the owner one reminder line".split('|'),
    ...'When owner decisions or the process change|Configuration owns prompt, interval and enabled intent|i247 schedule status|i247 schedule bind|not a second timer inventory|pending mandatory one-shot obligations|not an installed timer'.split('|'),
  ]) expect(text).toContain(phrase);
  for (const instruction of [...Object.values(supervision.loadCheck), ...Object.values(supervision.control)]) {
    expect(text.split(instruction)).toHaveLength(2);
  }
  for (const instruction of [...Object.values(supervision.closedLoop), ...Object.values(supervision.findings)]) {
    expect(text.split(instruction)).toHaveLength(2);
  }
  expect(JSON.stringify(context.supervision)).not.toContain('#147');
  expect(text).not.toContain('#147');
  expect(source).not.toContain('startup-friction');
  expect(supervision.closedLoop.effect).toMatch(/sent.*consumed.*effective/);
  expect(supervision.closedLoop.report).toMatch(/immediate.*systemic.*warranted/);
  expect(supervision.startup.tick).toMatch(/reuse a fresh board.*instead of repeating a full-board pass.*even while the owner is busy/);
  expect(supervision.findings.discovery).toMatch(/configured board and finding inventory/);
  expect(supervision.findings.lifecycle).toMatch(/24-hour.*runtime verification evidence.*quiet day/);
  expect(context.validation).toEqual({ identity: expect.stringContaining('--role supervisor') as unknown });
  for (const phrase of ['make quick', 'validation.ci:', 'validation.attachments', 'no decision authoring command']) {
    expect(text).not.toContain(phrase);
  }
  expect(supervision.maxActiveImplementers).toBe(4);
  expect(supervision.featureFreeze).toContain('unknown');
  config.supervision = {};
  expect(readStartupBriefing(startupContext(config, 'supervisor', 'example')).supervision).toMatchObject({
    maxActiveImplementers: 4, featureFreeze: expect.stringContaining('unknown') as unknown,
  });
});

it('reports an unknown implementer limit when the project has no configured ceiling', () => {
  const config = configuration();
  delete config.tasks.maxActive;
  const context = readStartupBriefing(startupContext(config, 'supervisor', 'example'));
  expect(context.supervision?.maxActiveImplementers).toContain('unknown');
  expect(renderBriefing(JSON.stringify(context))).toContain('unknown — ask owner');
});

it('renders owner policy values from config independently for each project', () => {
  const config = configuration();
  Object.assign(config, { ...config, tasks: { ...config.tasks, maxActive: 7 }, supervision: { featureFreeze: true } });
  config.tasks.maxActive = 2;
  config.supervision = { featureFreeze: false };
  const parsed = parseConfig(config);
  for (const [project, cap, freeze] of [['example', 2, false], ['other', 7, true]] as const) {
    const selected = { ...parsed, id: project, tasks: { ...parsed.tasks, maxActive: cap }, supervision: { featureFreeze: freeze } };
    const source = startupContext(selected, 'supervisor', project);
    const context = readStartupBriefing(source);
    expect(context.supervision).toMatchObject({ maxActiveImplementers: cap, featureFreeze: freeze });
    const { supervision } = context;
  if (!supervision) throw new Error('Expected supervisor guidance');
  const text = renderBriefing(source);
    expect(text).toContain(`supervision.maxActiveImplementers: ${cap}`);
    expect(text).toContain(`supervision.featureFreeze: ${freeze}`);
  }
});

it.each([{ maxActiveImplementers: 0 }, { maxActiveImplementers: 1.5 }, { featureFreeze: 'yes' }, { unknown: true }])('rejects invalid supervision policy %j', supervision => {
  const config = configuration();
  expect(() => parseConfig({ ...config,  ...{ ...config, supervision } , id: "example"})).toThrow();
});

it('uses the canonical role guidance and existing configured context paths', () => {
  const config = configuration();
  const context = readStartupBriefing(startupContext(config, 'supervisor', 'example'));
  expect(context.supervision).toMatchObject({ ...supervisorGuidance, control: { ...supervisorGuidance.control,
    ticks: expect.stringContaining(supervisorGuidance.control.ticks) as unknown,
  } });
  for (const path of Object.values(context.project.context) as string[]) {
    expect(existsSync(resolve(config.root, path))).toBe(true);
  }
  expect(context.project.context.reference).toBe('docs/interfaces.md');
  expect(renderBriefing(JSON.stringify(context))).not.toContain('docs/reference/commands.md');
});
