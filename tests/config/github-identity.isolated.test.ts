import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { expect, it } from 'vitest';
import { parseConfig } from '../../src/config/config.js';
import { applyOperational } from '../../src/config/operational-values.js';

it('normalizes readiness from either format and keeps identity through operational validation', () => {
  const legacy = parse(readFileSync('tests/fixtures/factory.yaml', 'utf8')) as { githubReadiness: Record<string, unknown> };
  const { githubReadiness, ...other } = legacy;
  const identity = { bot: { appId: 'env:APP_ID', installationId: 456, privateKeyRef: 'env:APP_KEY' } };
  const migrated = { ...other, github: { readiness: githubReadiness, identity } };
  const config = parseConfig(migrated, 'tests/fixtures');
  expect(config.githubReadiness).toEqual(parseConfig(legacy, 'tests/fixtures').githubReadiness);
  expect(config.githubIdentity).toEqual(identity);
  expect(applyOperational(config, config.id, {}).githubIdentity).toEqual(identity);
  expect(() => parseConfig({ ...migrated, githubReadiness })).toThrow('Move the full githubReadiness block to github.readiness');
  expect(() => parseConfig({ ...migrated, github: { ...migrated.github, identity: { bot: { ...identity.bot, privateKeyRef: 'literal text' } } } })).toThrow('privateKeyRef');
});

it('keeps credentials opt-in in the checked-in environment template and trusts the owner for i247 READY', () => {
  const env = readFileSync('.env.example', 'utf8');
  expect(env.match(/^# I247_GITHUB_[A-Z_]+=/gm)).toEqual([
    '# I247_GITHUB_IDENTITY=', '# I247_GITHUB_APP_ID=', '# I247_GITHUB_APP_INSTALLATION_ID=', '# I247_GITHUB_APP_PRIVATE_KEY=',
  ]);
  expect(env).not.toMatch(/^I247_GITHUB_|BEGIN .*PRIVATE KEY/m);
  const config = parseConfig(parse(readFileSync('i247.yaml', 'utf8')) as unknown);
  expect(config.githubReadiness?.trustedApprovers).toEqual(['blitz-1306']);
});
