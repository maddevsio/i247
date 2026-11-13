import { catalogFixture, nativePage, nativeRate, nativeTaskFixture, setNativePriority } from './native-fixture.js';
import { afterAll } from 'vitest';

import { fixtureConfigFile } from './fixture.js';

const fixtureFile = fixtureConfigFile();

afterAll(fixtureFile.remove);



import { spawnSync } from 'node:child_process';

import { writeFileSync } from 'node:fs';

import { join } from 'node:path';

import { temporaryDirectory } from './temp-directory.js';

import { afterEach, expect, it, vi } from 'vitest';


import * as yaml from 'yaml';

import * as configFile from '../src/config-file.js';

afterEach(() => { process.exitCode = undefined; vi.restoreAllMocks(); });


it.each(['review', 'decide'])('reports oversized %s notes through the real entry point without GitHub access', command => {
  const directory = temporaryDirectory('oversize-notes-');
  const notes = join(directory.path, 'notes.md');
  writeFileSync(notes, 'x'.repeat(16001));
  const result = spawnSync(process.execPath, ['--import', 'tsx', 'src/main.ts', '--quiet', '--config', fixtureFile.path, '--project', 'example', '--role', 'reviewer', '--session', 'test', '--issue', '8', '--pr', '17', '--verdict', 'approve', '--notes', notes, command], { cwd: process.cwd(), env: { PATH: '' }, encoding: 'utf8', timeout: 30000 });
  expect(result.status).toBe(2);
  expect(result.stdout).toBe('');
  expect(result.stderr).toBe('refused: NOTES limit is 16000 characters; actual length 16001\ngithub calls: 0 (writes 0) · REST 0 · GraphQL 0 · graphql points: 0\n');
  directory.remove();
}, 35000);


it.each(['task-assign', 'task-start', 'task-result', 'task-release', 'task-ready', 'deliver'])('refuses unsupported %s schema help with exit 2 instead of a stack trace', command => {
  const result = spawnSync(process.execPath, ['--import', 'tsx', 'src/main.ts', '--quiet', '--config', fixtureFile.path, '--project', 'example', '--role', 'implementer', 'command-help', command], { env: { PATH: '' }, encoding: 'utf8', timeout: 30000 });
  expect(result.status).toBe(2);
  expect(result.stderr).toBe('refused: Input schema help supports task-update and task-decision; use i247 help for verb parameters\ngithub calls: 0 (writes 0) · REST 0 · GraphQL 0 · graphql points: 0\n');
  expect(result.stdout).toBe('');
}, 35000);


it.each([
  ['effort', '', 'Too small'],
  ['effort', 7, 'expected string'],
  ['effort', null, 'expected string'],
  ['effort', false, 'expected string'],
  ['effort', [], 'expected string'],
  ['effort', {}, 'expected string'],
  ['options', [], 'expected record'],
  ['options', 'text', 'expected record'],
  ['options', 7, 'expected record'],
  ['options', null, 'expected record'],
  ['options', false, 'expected record'],
  ['unexpected', true, 'Unrecognized key'],
] as const)('refuses invalid profile %s=%j without a stack trace', (field, value, diagnostic) => {
  const directory = temporaryDirectory('invalid-profile-');
  try {
    const config = configFile.loadConfig('examples/factory.yaml');
    const path = join(directory.path, 'config.yaml');
    writeFileSync(path, yaml.stringify({ ...config, profiles: { ...config.profiles, coordinator: { ...config.profiles.coordinator, [field]: value } } }));
    const result = spawnSync(process.execPath, ['--import', 'tsx', 'src/main.ts', '--quiet', '--config', path, '--project', 'example', '--role', 'coordinator', '--format', 'json', 'briefing'], { env: { PATH: '' }, encoding: 'utf8', timeout: 30000 });
    expectSingleRefusal(result);
    expect(result.stderr).toContain('refused: profiles.coordinator');
    expect(result.stderr).toContain(field);
    expect(result.stderr).toContain(diagnostic);
    expect(result.stderr).not.toContain('at ');
  } finally { directory.remove(); }
}, 35000);


it.each(['ci-status', 'task-new'])('reports and retries a real %s rate-limit refusal through the CLI process', command => {
  const directory = temporaryDirectory('github-rate-cli-');
  const gh = join(directory.path, 'gh');
  const mode = join(directory.path, 'mode');
  const input = join(directory.path, 'task.md');
  const config = configFile.loadConfig(fixtureFile.path);
  config.projects.example.root = directory.path; config.projects.example.context = {};
  const configPath = join(directory.path, 'config.json'); writeFileSync(configPath, JSON.stringify(config));
  writeFileSync(join(directory.path, 'git'), `#!${process.execPath}\nconsole.log('${'a'.repeat(40)}');\n`, { mode: 0o700 });
  const catalog = catalogFixture();
  const definitions = { organization: { issueFields: { nodes: [{ __typename: 'IssueFieldSingleSelect', ...catalog.field, name: 'Priority' }], pageInfo: nativePage }, issueTypes: { nodes: catalog.types, pageInfo: nativePage } }, rateLimit: nativeRate };
  const issue = { repository: { issue: setNativePriority(nativeTaskFixture(99), 'Medium') }, rateLimit: nativeRate };
  writeFileSync(input, '## Problem / goal\n\nGoal.\n\n## In scope\n\nScope.\n\n## Out of scope\n\nOther work.\n\n## Acceptance criteria\n\n- [ ] **AC-01** — make check and CI check green on the head SHA; independent review.\n');
  writeFileSync(gh, `#!${process.execPath}\nconst fs = require('node:fs');\nif (process.argv.includes('rate_limit')) console.log(JSON.stringify({resources:{core:{remaining:0,limit:5000,reset:1794407580}}}));\nelse if (fs.readFileSync(${JSON.stringify(mode)}, 'utf8') === 'fail') { process.stdout.write('HTTP/2 403\\r\\nRetry-After: 1\\r\\n\\r\\n{}'); console.error('gh: API rate limit exceeded (HTTP 403)'); process.exitCode=1; }\nelse if (process.argv.includes('graphql')) { const request = JSON.parse(fs.readFileSync(0, 'utf8')); console.log(JSON.stringify({data:request.query.includes('organization(')?${JSON.stringify(definitions)}:${JSON.stringify(issue)}})); }\nelse if (process.argv.includes('--paginate')) process.stdout.write('');\nelse if (process.argv.includes('POST')) { fs.writeFileSync(${JSON.stringify(join(directory.path, 'body'))}, fs.readFileSync(0, 'utf8')); console.log(JSON.stringify({number:99,html_url:'https://github.com/maddevsio/project-24-7/issues/99'})); }\nelse if (process.argv.includes('PATCH')) { fs.writeFileSync(${JSON.stringify(join(directory.path, 'body'))}, fs.readFileSync(0, 'utf8')); console.log('{}'); }\nelse if (process.argv.some(arg => arg.endsWith('/issues/99'))) { const payload = JSON.parse(fs.readFileSync(${JSON.stringify(join(directory.path, 'body'))}, 'utf8')); console.log(JSON.stringify({...payload,labels:payload.labels.map(name=>({name}))})); }\nelse console.log(JSON.stringify(process.argv.includes('POST') ? {number:99,html_url:'https://github.com/maddevsio/project-24-7/issues/99'} : {total_count:0,workflow_runs:[]}));\n`, { mode: 0o700 });
  const args = ['--import', 'tsx', 'src/main.ts', '--quiet', '--config', configPath, '--project', 'example', command,
    ...(command === 'ci-status' ? ['--sha', 'a'.repeat(40)] : ['--role', 'coordinator', '--session', 'root', '--title', 'Task', '--priority', 'medium', '--input-file', input])];
  const options = { env: { ...process.env, PATH: `${directory.path}:${process.env.PATH}`, XDG_CACHE_HOME: directory.path }, encoding: 'utf8' as const, timeout: 30000 };
  writeFileSync(mode, 'fail');
  const refused = spawnSync(process.execPath, args, options);
  expect(refused.status).toBe(2);
  expect(refused.stdout).toBe('');
  expect(refused.stderr).toBe(command === 'ci-status'
    ? 'GitHub rate limit: 0 left, resets 14:33\ngithub calls: 3 (writes 0) · REST 3 · GraphQL 0 · graphql points: 0\n'
    : 'GitHub GraphQL rate limit; retry the same command after 1s\ngithub calls: 1 (writes 0) · REST 0 · GraphQL 1 · graphql points: 0+unknown\n');
  writeFileSync(mode, 'success');
  const retry = spawnSync(process.execPath, args, options);
  expect(retry.status, retry.stderr).toBe(0);
  expect(retry.stderr).toMatch(/^github calls: \d+ \(writes \d+\) · REST \d+ · GraphQL \d+ · graphql points: \d+(?:\+unknown)?\n$/);
  directory.remove();

}, 35000);


it('refuses branch writes with a single runtime diagnostic before any external write', () => {
  const result = spawnSync(process.execPath, ['--import', 'tsx', 'src/main.ts', '--quiet', '--config', 'examples/factory.yaml', '--project', 'i247', '--role', 'implementer', '--session', 'builder', '--issue', '181', 'task-start'], { env: { PATH: '' }, encoding: 'utf8', timeout: 30000 });
  expectSingleRefusal(result);
  expect(result.stderr).toContain('refused: Live writes require a verified release; use ');
});


function expectSingleRefusal(result: ReturnType<typeof spawnSync>) {
  expect(result.status).toBe(2);
  expect(result.stdout).toBe('');
  expect(String(result.stderr).trim().split('\n')).toHaveLength(2);
  expect(result.stderr).toContain('github calls: 0 (writes 0) · REST 0 · GraphQL 0 · graphql points: 0\n');
}


it.each(['task-new', 'task-edit', 'task-start', 'task-status', 'briefing', 'ci-status', 'github-call', 'verify', 'board', 'capacity', 'handover', 'deliver-queue'])('refuses %s parameter and config errors at the entry point', command => {
  const directory = temporaryDirectory('input-contract-');
  try {
    const invalid = join(directory.path, 'invalid.yaml');
    writeFileSync(invalid, 'projects: [');
    for (const flags of [[], ['--unknown'], ['--config', invalid, '--project', 'example', '--role', 'coordinator']]) {
      const result = spawnSync(process.execPath, ['--import', 'tsx', 'src/main.ts', '--quiet', command, ...flags], { env: { PATH: '' }, encoding: 'utf8', timeout: 30000 });
      expectSingleRefusal(result);
      expect(result.stderr).toMatch(/^refused: /);
      expect(result.stderr).not.toContain('at runCli');
    }
  } finally { directory.remove(); }
}, 35000);


it.each(['heading', 'quality', 'header'])('reports actionable task-new %s errors without a stack trace', failure => {
  const directory = temporaryDirectory('template-contract-');
  try {
    const input = join(directory.path, 'task.md');
    const sections = '## Problem / goal\nGoal\n## In scope\nScope\n## Out of scope\nOther\n## Acceptance criteria\n- [ ] **AC-01** — Tests pass.';
    writeFileSync(input, failure === 'heading' ? sections.replace('## Out of scope', '## Start condition') : failure === 'header' ? '| Wrong | Header |\n' + sections : sections);
    const result = spawnSync(process.execPath, ['--import', 'tsx', 'src/main.ts', '--quiet', 'task-new', '--config', fixtureFile.path, '--project', 'example', '--role', 'coordinator', '--session', 'test', '--title', 'Task', '--priority', 'medium', '--input-file', input, '--dry-run'], { env: { PATH: '' }, encoding: 'utf8', timeout: 30000 });
    expectSingleRefusal(result);
    expect(result.stderr).toContain(failure === 'heading' ? 'found ## Start condition; expected order:' : failure === 'header' ? 'no header or preamble' : 'Final quality criterion must require make check and CI check green on the head SHA; independent review');
  } finally { directory.remove(); }
}, 35000);


it.each(['json', 'config'])('refuses invalid %s input with complete selectors through the real CLI', failure => {
  const directory = temporaryDirectory('review-input-');
  try {
    const input = join(directory.path, 'request.json');
    const missing = join(directory.path, 'missing.yaml');
    writeFileSync(input, '{"action":');
    const args = ['--config', failure === 'config' ? missing : fixtureFile.path, '--project', 'example', '--role', 'coordinator', '--session', 'test', '--input-file', input,
      ...(failure === 'config' ? ['task-new', '--title', 'Task', '--dry-run'] : ['github-call', 'github.update'])];
    const result = spawnSync(process.execPath, ['--import', 'tsx', 'src/main.ts', '--quiet', ...args], { env: { PATH: '' }, encoding: 'utf8', timeout: 30000 });
    expectSingleRefusal(result);
    expect(result.stderr).toBe(failure === 'json'
      ? `refused: Invalid JSON input in ${input}; correct the file to contain valid JSON\ngithub calls: 0 (writes 0) · REST 0 · GraphQL 0 · graphql points: 0\n`
      : `refused: Config file not found: ${missing}; set CONFIG to an existing configuration file\ngithub calls: 0 (writes 0) · REST 0 · GraphQL 0 · graphql points: 0\n`);
  } finally { directory.remove(); }
}, 35000);
it('prints one migration diagnostic for the retired supervisor role', () => {
  const result = spawnSync(process.execPath, ['--import', 'tsx', 'src/main.ts', '--quiet', 'briefing', '--role', 'root'], { encoding: 'utf8' });
  expect(result.status).toBe(2);
  expect(result.stdout).toBe('');
  expect(result.stderr).toBe('refused: Role root was renamed; use supervisor\ngithub calls: 0 (writes 0) · REST 0 · GraphQL 0 · graphql points: 0\n');
});
