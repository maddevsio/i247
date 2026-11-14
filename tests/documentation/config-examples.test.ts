import { expect, it } from 'vitest';
import { parse } from 'yaml';
import { readFileSync } from 'node:fs';
import { configExampleErrors, defaultBlock } from '../../src/documentation/config-examples.ts';

const baseline = parse(readFileSync('examples/factory.yaml', 'utf8'));
it('validates complete and nested fragments with the production schema', () => {
  expect(configExampleErrors('projects:\n  example:\n    ci: { runners: 2 }', baseline)).toEqual([]);
  expect(configExampleErrors('projects:\n  example:\n    ci: { runners: 0 }', baseline)[0]).toContain('runners');
  expect(configExampleErrors('projects:\n  example:\n    ci: { invented: true }', baseline)[0]).toContain('invented');
  expect(configExampleErrors('roles: invalid', baseline)[0]).toContain('roles');
  expect(configExampleErrors('roles: null', baseline)[0]).toContain('roles');
  expect(configExampleErrors('null', baseline)).not.toEqual([]);
  expect(configExampleErrors('[invalid', baseline)).not.toEqual([]);
  expect(configExampleErrors('projects: { example: { priorities: [high] } }', baseline)).toEqual([]);
});
it('generates actual defaults and refuses unknown and nondefault keys', () => {
  expect(defaultBlock('projects.*.ci.runners,projects.*.language')).toBe('- `projects.*.ci.runners`: `1`\n- `projects.*.language`: `"en"`');
  expect(defaultBlock('projects.*.githubReadiness.metadataBudgetBytes')).toContain('`60000`');
  expect(() => defaultBlock('unknown')).toThrow('No schema default');
  expect(() => defaultBlock('version')).toThrow('No schema default');
});
