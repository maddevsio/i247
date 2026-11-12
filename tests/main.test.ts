import { afterAll } from 'vitest';
import { fixtureConfigFile } from './fixture.js';
const fixtureFile = fixtureConfigFile();
afterAll(fixtureFile.remove);
import { createHash } from 'node:crypto';
import { canonicalState } from './github-fixture.js';
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { temporaryDirectory } from './temp-directory.js';
import { afterEach, expect, it, vi } from 'vitest';

import * as yaml from 'yaml';
import * as configFile from '../src/config-file.js';

vi.mock('../src/cli.js', () => ({ runCli: vi.fn() }));
afterEach(() => { process.exitCode = undefined; vi.restoreAllMocks(); });

it('prints expected refusals on one stderr line with exit 2 and preserves unexpected failures', async () => {
  for (const expected of ['domain', 'schema', 'rate-limit', 'reserve', 'argument', 'unexpected', 'non-error', 'internal-code', 'internal-syntax', 'unavailable']) {

    vi.resetModules();
    const { GithubReserve, VerbRefusal } = await import('../src/verb-refusal.js');
    const { runCli } = await import('../src/cli.js');
    const { GithubRateLimit } = await import('../src/github-process.js');
    const { z } = await import('zod');
    const schema = z.object({ profiles: z.object({ default: z.object({ effort: z.string() }) }) }).safeParse({ profiles: { default: { effort: 7 } } });
    const error = expected === 'unavailable' ? new VerbRefusal('GitHub unavailable (HTTP 503); retry the same command') : expected === 'internal-syntax' ? new SyntaxError('Internal parsing failure') : expected === 'non-error' ? 'Unexpected thrown value' : expected === 'internal-code' ? Object.assign(new Error('Internal I/O failure'), { code: 'EIO' }) : expected === 'argument' ? Object.assign(new Error('Unknown option --bad'), { code: 'ERR_PARSE_ARGS_UNKNOWN_OPTION' }) : expected === 'reserve' ? new GithubReserve('GitHub reserve: 1499 left < 1500, resets 14:33') : expected === 'rate-limit' ? new GithubRateLimit('GitHub rate limit: 0 left, resets 14:33') : expected === 'schema' ? schema.error : expected === 'domain' ? new VerbRefusal('Delivery blocked:\nMissing result\r\nReview required') : new Error('Transport failed');


    vi.mocked(runCli).mockImplementation(() => { throw error; });
    const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const stdout = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    if (!['unexpected', 'non-error', 'internal-code', 'internal-syntax'].includes(expected)) {
      await import('../src/main.js');
      expect(stderr.mock.calls).toEqual([[expected === 'unavailable' ? 'GitHub unavailable (HTTP 503); retry the same command\n' : expected === 'argument' ? 'refused: Unknown option --bad\n' : expected === 'reserve' ? 'GitHub reserve: 1499 left < 1500, resets 14:33\n' : expected === 'rate-limit' ? 'GitHub rate limit: 0 left, resets 14:33\n' : expected === 'domain' ? 'refused: Delivery blocked: Missing result Review required\n' : 'refused: profiles.default.effort: Invalid input: expected string, received number\n'], ['github calls: 0 (writes 0)\n']]);

      expect(process.exitCode).toBe(2);
    } else {
      await expect(import('../src/main.js')).rejects.toBe(error);
      expect(stderr.mock.calls).toEqual([['github calls: 0 (writes 0)\n']]);
      expect(process.exitCode).toBeUndefined();
    }
    expect(stdout).not.toHaveBeenCalled();
    process.exitCode = undefined;
    vi.restoreAllMocks();
  }
});

it.each(['review', 'decide'])('reports oversized %s notes through the real entry point without GitHub access', command => {
  const directory = temporaryDirectory('oversize-notes-');
  const notes = join(directory.path, 'notes.md');
  writeFileSync(notes, 'x'.repeat(16001));
  const result = spawnSync(process.execPath, ['--import', 'tsx', 'src/main.ts', '--config', fixtureFile.path, '--project', 'project-24-7', '--role', 'reviewer', '--session', 'test', '--issue', '8', '--pr', '17', '--verdict', 'approve', '--notes', notes, command], { cwd: process.cwd(), env: { PATH: '' }, encoding: 'utf8', timeout: 30000 });
  expect(result.status).toBe(2);
  expect(result.stdout).toBe('');
  expect(result.stderr).toBe('refused: NOTES limit is 16000 characters; actual length 16001\ngithub calls: 0 (writes 0)\n');
  directory.remove();
}, 35000);

it.each(['read', 'write', 'history'])('reports the metadata %s cap with exit 2 on one stderr line', async mode => {
  vi.resetModules();
  const { readBodyState, replaceBodyState, metadataStart, metadataEnd } = await import('../src/github-body.js');
  const { runCli } = await import('../src/cli.js');
  const large = 'x'.repeat(65537);
  const state = canonicalState();
  state.execution = undefined;
  state.requirements = { algorithm: 'sha256', hash: createHash('sha256').update(large).digest('hex'), snapshot: large };
  vi.mocked(runCli).mockImplementation(() => {
    if (mode === 'read') readBodyState(`${metadataStart}\n${large}\n${metadataEnd}`, state.issue);
    else {
      if (mode === 'history') {
        state.requirements = canonicalState().requirements;
        state.requests = Array.from({ length: 31 }, (_, i) => ({ id: `pending-${i}`, digest: 'a'.repeat(64),
          publication: { pr: 17, sha: 'a'.repeat(40), workCycle: 1, status: 'pending', error: null } }));
      }
      replaceBodyState('', state);
    }
  });
  const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  await import('../src/main.js');
  expect(stderr.mock.calls).toEqual([[mode === 'history'
    ? 'refused: Metadata requests limit 30: all remaining entries are pending or referenced\n'
    : mode === 'read' ? 'refused: Production metadata exceeds 65536-byte cap\n' : expect.stringMatching(/^refused: Metadata body cannot fit 60000-byte target within 65536-byte cap: largest protected fields requirements=\d+ bytes, [A-Za-z]+=\d+ bytes, [A-Za-z]+=\d+ bytes\n$/)], ['github calls: 0 (writes 0)\n']]);
  expect(process.exitCode).toBe(2);
});

it.each(['task-assign', 'task-start', 'task-result', 'review', 'decide', 'task-release', 'task-ready', 'deliver'])('refuses unsupported %s schema help with exit 2 instead of a stack trace', command => {
  const result = spawnSync(process.execPath, ['--import', 'tsx', 'src/main.ts', '--config', fixtureFile.path, '--project', 'project-24-7', '--role', 'implementer', 'command-help', command], { env: { PATH: '' }, encoding: 'utf8', timeout: 30000 });
  expect(result.status).toBe(2);
  expect(result.stderr).toBe('refused: Input schema help supports task-update and task-decision; use make help for verb parameters\ngithub calls: 0 (writes 0)\n');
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
    const result = spawnSync(process.execPath, ['--import', 'tsx', 'src/main.ts', '--config', path, '--project', 'project-24-7', '--role', 'coordinator', '--format', 'json', 'briefing'], { env: { PATH: '' }, encoding: 'utf8', timeout: 30000 });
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
  writeFileSync(input, '## Problem / goal\n\nGoal.\n\n## In scope\n\nScope.\n\n## Out of scope\n\nOther work.\n\n## Acceptance criteria\n\n- [ ] **AC-01** — make check and CI check green on the head SHA; independent review.\n');
  writeFileSync(gh, `#!${process.execPath}\nconst fs = require('node:fs');\nif (process.argv.includes('rate_limit')) console.log(JSON.stringify({resources:{core:{remaining:0,limit:5000,reset:1794407580}}}));\nelse if (fs.readFileSync(${JSON.stringify(mode)}, 'utf8') === 'fail') { console.error('gh: API rate limit exceeded (HTTP 403)'); process.exitCode=1; }\nelse if (process.argv.includes('--paginate')) process.stdout.write('');\nelse if (process.argv.includes('POST')) { fs.writeFileSync(${JSON.stringify(join(directory.path, 'body'))}, fs.readFileSync(0, 'utf8')); console.log(JSON.stringify({number:99,html_url:'https://github.com/maddevsio/project-24-7/issues/99'})); }\nelse if (process.argv.includes('PATCH')) { fs.writeFileSync(${JSON.stringify(join(directory.path, 'body'))}, fs.readFileSync(0, 'utf8')); console.log('{}'); }\nelse if (process.argv.some(arg => arg.endsWith('/issues/99'))) console.log(fs.readFileSync(${JSON.stringify(join(directory.path, 'body'))}, 'utf8'));\nelse console.log(JSON.stringify(process.argv.includes('POST') ? {number:99,html_url:'https://github.com/maddevsio/project-24-7/issues/99'} : {total_count:0,workflow_runs:[]}));\n`, { mode: 0o700 });
  const args = ['--import', 'tsx', 'src/main.ts', '--config', fixtureFile.path, '--project', 'project-24-7', command,
    ...(command === 'ci-status' ? ['--sha', 'a'.repeat(40)] : ['--role', 'coordinator', '--session', 'root', '--title', 'Task', '--input-file', input])];
  const options = { env: { ...process.env, PATH: `${directory.path}:${process.env.PATH}` }, encoding: 'utf8' as const, timeout: 30000 };
  writeFileSync(mode, 'fail');
  const refused = spawnSync(process.execPath, args, options);
  expect(refused.status).toBe(2);
  expect(refused.stdout).toBe('');
  expect(refused.stderr).toBe(`GitHub rate limit: 0 left, resets 14:33\ngithub calls: 3 (writes 0)\n`);
  writeFileSync(mode, 'success');
  const retry = spawnSync(process.execPath, args, options);
  expect(retry.status).toBe(0);
  expect(retry.stderr).toMatch(/^github calls: \d+ \(writes \d+\)\n$/);
  directory.remove();

}, 35000);

it('refuses branch writes with a single runtime diagnostic before any external write', () => {
  const result = spawnSync(process.execPath, ['--import', 'tsx', 'src/main.ts', '--config', 'examples/factory.yaml', '--project', 'project-24-7', '--role', 'implementer', '--session', 'builder', '--issue', '181', 'task-start'], { env: { PATH: '' }, encoding: 'utf8', timeout: 30000 });
  expectSingleRefusal(result);
  expect(result.stderr).toContain('refused: Live writes require a verified release; use make -s -C');
});

function expectSingleRefusal(result: ReturnType<typeof spawnSync>) {
  expect(result.status).toBe(2);
  expect(result.stdout).toBe('');
  expect(String(result.stderr).trim().split('\n')).toHaveLength(2);
  expect(result.stderr).toContain('github calls: 0 (writes 0)\n');
}

it.each(['task-new', 'task-edit', 'task-start', 'task-status', 'briefing', 'ci-status', 'github-call', 'verify', 'board', 'capacity', 'handover', 'deliver-queue'])('refuses %s parameter and config errors at the entry point', command => {
  const directory = temporaryDirectory('input-contract-');
  try {
    const invalid = join(directory.path, 'invalid.yaml');
    writeFileSync(invalid, 'projects: [');
    for (const flags of [[], ['--unknown'], ['--config', invalid, '--project', 'project-24-7', '--role', 'coordinator']]) {
      const result = spawnSync(process.execPath, ['--import', 'tsx', 'src/main.ts', command, ...flags], { env: { PATH: '' }, encoding: 'utf8', timeout: 30000 });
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
    const result = spawnSync(process.execPath, ['--import', 'tsx', 'src/main.ts', 'task-new', '--config', fixtureFile.path, '--project', 'project-24-7', '--role', 'coordinator', '--session', 'test', '--title', 'Task', '--input-file', input, '--dry-run'], { env: { PATH: '' }, encoding: 'utf8', timeout: 30000 });
    expectSingleRefusal(result);
    expect(result.stderr).toContain(failure === 'heading' ? 'found ## Start condition; expected order:' : failure === 'header' ? 'copy the template header or omit it' : 'Final quality criterion must require make check and CI check green on the head SHA; independent review');
  } finally { directory.remove(); }
}, 35000);

it.each(['json', 'config'])('refuses invalid %s input with complete selectors through the real CLI', failure => {
  const directory = temporaryDirectory('review-input-');
  try {
    const input = join(directory.path, 'request.json');
    const missing = join(directory.path, 'missing.yaml');
    writeFileSync(input, '{"action":');
    const args = ['--config', failure === 'config' ? missing : fixtureFile.path, '--project', 'project-24-7', '--role', 'coordinator', '--session', 'test', '--input-file', input,
      ...(failure === 'config' ? ['task-new', '--title', 'Task', '--dry-run'] : ['github-call', 'github.update'])];
    const result = spawnSync(process.execPath, ['--import', 'tsx', 'src/main.ts', ...args], { env: { PATH: '' }, encoding: 'utf8', timeout: 30000 });
    expectSingleRefusal(result);
    expect(result.stderr).toBe(failure === 'json'
      ? `refused: Invalid JSON input in ${input}; correct the file to contain valid JSON\ngithub calls: 0 (writes 0)\n`
      : `refused: Config file not found: ${missing}; set CONFIG to an existing configuration file\ngithub calls: 0 (writes 0)\n`);
  } finally { directory.remove(); }
}, 35000);
