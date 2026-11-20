import { expect, it } from 'vitest';
import { parse } from 'yaml';
import { readFileSync } from 'node:fs';
import { configExampleErrors, defaultBlock } from '../../src/documentation/config-examples.ts';

const baseline: unknown = parse(readFileSync('i247.bootstrap.yaml', 'utf8'));
it('validates complete and nested fragments with the production schema', () => {
  expect(configExampleErrors('ci: { runners: 2 }', baseline)).toEqual([]);
  expect(configExampleErrors('ci: { runners: 0 }', baseline)[0]).toContain('runners');
  expect(configExampleErrors('ci: { invented: true }', baseline)[0]).toContain('invented');
  expect(configExampleErrors('roles: invalid', baseline)[0]).toContain('roles');
  expect(configExampleErrors('roles: null', baseline)[0]).toContain('roles');
  expect(configExampleErrors('null', baseline)).not.toEqual([]);
  expect(configExampleErrors('[invalid', baseline)).not.toEqual([]);
  expect(configExampleErrors('priorities: [high]', baseline)).toEqual([]);
});
it('generates actual defaults and refuses unknown and nondefault keys', () => {
  expect(defaultBlock('ci.runners,language')).toBe('- `ci.runners`: `1`\n- `language`: `"en"`');
  expect(defaultBlock('githubReadiness.metadataBudgetBytes')).toContain('`60000`');
  const defaults = defaultBlock('*');
  expect(defaults).toContain('- `ci.runners`: `1`');
  expect(defaults).not.toContain('- `version`:');
  expect(() => defaultBlock('unknown')).toThrow('No schema default');
  expect(() => defaultBlock('version')).toThrow('No schema default');
});
