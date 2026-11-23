import { startupContext } from '../../src/bootstrap/bootstrap.js';
import { alias } from '../../src/bootstrap/message-alias.js';
import { nextAssignmentAlias } from '../../src/bootstrap/agent-alias.js';
import { renderBriefingDetails } from '../../src/bootstrap/render-briefing.js';
import { parseConfig } from '../../src/config/config.js';
import { expect, it } from 'vitest';
import { configuration } from '../fixtures/fixture.js';

it('uses a single assignment name and default or custom no-task role names', () => {
  const config = configuration();
  expect(alias(config, 'reviewer')).toBe('reviewer');
  config.roles.reviewer.alias = 'rev';
  expect(alias(config, 'reviewer')).toBe('rev');
  expect(nextAssignmentAlias(8, 'reviewer', null, false, 'rev')).toBe('rev-8');
  const source = startupContext(config, 'reviewer', 'example', undefined, 'rev-8-c2-2');
  expect(JSON.parse(source) as unknown).toHaveProperty('alias', 'rev-8-c2-2');
  expect(renderBriefingDetails(source)).toContain('Alias: rev-8-c2-2.');
  expect(source).not.toContain('Substitute');
  expect(source).toContain('Honour STOP only from the owner');
  expect(() => parseConfig({ ...config, roles: { ...config.roles, reviewer: { ...config.roles.reviewer, alias: 'bad word' } } })).toThrow();
});
