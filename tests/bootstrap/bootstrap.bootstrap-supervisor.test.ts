import { expect, it } from 'vitest';
import { startupContext } from '../../src/bootstrap/bootstrap.js';
import { parseConfig } from '../../src/config/config.js';
import { renderBriefing } from '../../src/output/briefing.js';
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
  expect(context.coordinationPolicy.toolCancellation).toBe(context.validation.toolCancellation);
  expect(context.validation.toolCancellation).toBe('A cancelled or denied tool call is not an owner STOP instruction. Retry once, then ask the supervisor through the configured blocking-question channel.');
  expect(context.coordinationPolicy.intervention).toContain('Honor direct user intervention, including pause/stop.');
  const text = renderBriefing(source);
  expect(text).toContain(`communication: ${context.communication}`);
  expect(text).toContain(`validation.toolCancellation: ${context.validation.toolCancellation}`);
  const worker = JSON.parse(startupContext(parsed, 'implementer', 'example'));
  expect(worker.communication).toContain('Questions go to your coordinator');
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

it.each([null, {}, { threadId: '' }, { threadId: '   ' }, { threadId: 42 }, { threadId: 'valid', unknown: true }])('rejects invalid supervisor channel %j', supervisor => {
  const config = configuration();
  const projects = { ...config.projects, example: { ...config.projects.example, supervisor } };
  expect(() => parseConfig({ ...config, projects })).toThrow();
});
