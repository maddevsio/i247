import { catalogFixture, nativePage, nativeRate, nativeTaskFixture, setNativePriority } from '../fixtures/native-fixture.js';
import * as configFile from '../../src/config/tracked-config.js';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { testConfigFile } from '../fixtures/config-file.js';
import { mainProcessFixture } from '../fixtures/main-process.js';
import { issueInstallation } from '../fixtures/github-update/issue-installation.js';


it.each(['ci-status', 'task-new'])('reports and retries a real %s rate-limit refusal through the CLI process', command => {
  const directory = mainProcessFixture('github-rate-cli-');
  onTestFinished(directory.remove);
  const gh = join(directory.path, 'gh');
  const mode = join(directory.path, 'mode');
  const input = join(directory.path, 'task.md');
  const config = configFile.readTrackedConfig(testConfigFile().path);
  config.root = directory.path; config.context = {};
  issueInstallation(config);
  const configPath = join(directory.path, 'config.json'); writeFileSync(configPath, JSON.stringify(config));
  writeFileSync(join(directory.path, 'git'), `#!${process.execPath}\nconsole.log('${'a'.repeat(40)}');\n`, { mode: 0o700 });
  const catalog = catalogFixture();
  const definitions = { organization: { issueFields: { nodes: [{ __typename: 'IssueFieldSingleSelect', ...catalog.field, name: 'Priority' }], pageInfo: nativePage }, issueTypes: { nodes: catalog.types, pageInfo: nativePage } }, rateLimit: nativeRate };
  const issue = { repository: { issue: setNativePriority(nativeTaskFixture(99), 'Medium') }, rateLimit: nativeRate };
  writeFileSync(input, '## Problem / goal\n\nGoal.\n\n## In scope\n\nScope.\n\n## Out of scope\n\nOther work.\n\n## Acceptance criteria\n\n- [ ] **AC-01** — make check and CI check green on the head SHA; independent review.\n');
  writeFileSync(gh, `#!${process.execPath}\nconst fs = require('node:fs');\nif (process.argv.includes('rate_limit')) console.log(JSON.stringify({resources:{core:{remaining:0,limit:5000,reset:1794407580}}}));\nelse if (fs.readFileSync(${JSON.stringify(mode)}, 'utf8') === 'fail') { process.stdout.write('HTTP/2 403\\r\\nRetry-After: 1\\r\\n\\r\\n{}'); console.error('gh: API rate limit exceeded (HTTP 403)'); process.exitCode=1; }\nelse if (process.argv.includes('graphql')) { const request = JSON.parse(fs.readFileSync(0, 'utf8')); console.log(JSON.stringify({data:request.query.includes('organization(')?${JSON.stringify(definitions)}:${JSON.stringify(issue)}})); }\nelse if (process.argv.includes('--paginate')) process.stdout.write('');\nelse if (process.argv.includes('POST')) { fs.writeFileSync(${JSON.stringify(join(directory.path, 'body'))}, fs.readFileSync(0, 'utf8')); console.log(JSON.stringify({number:99,html_url:'https://github.com/maddevsio/i247/issues/99'})); }\nelse if (process.argv.includes('PATCH')) { const path = ${JSON.stringify(join(directory.path, 'body'))}; const before = JSON.parse(fs.readFileSync(path,'utf8')); fs.writeFileSync(path, JSON.stringify({...before,...JSON.parse(fs.readFileSync(0,'utf8'))})); console.log('{}'); }\nelse if (process.argv.some(arg => arg.endsWith('/issues/99'))) { const payload = JSON.parse(fs.readFileSync(${JSON.stringify(join(directory.path, 'body'))}, 'utf8')); console.log(JSON.stringify({...payload,labels:payload.labels.map(name=>({name}))})); }\nelse console.log(JSON.stringify(process.argv.includes('POST') ? {number:99,html_url:'https://github.com/maddevsio/i247/issues/99'} : {total_count:0,workflow_runs:[]}));\n`, { mode: 0o700 });
  const args = ['dist/main.js', '--quiet', '--config', configPath, command,
    ...(command === 'ci-status' ? ['--sha', 'a'.repeat(40)] : ['--state', 'auto', '--role', 'coordinator', '--session', 'root', '--title', 'Task', '--priority', 'medium', '--input-file', input])];
  const options = { env: { ...process.env, PATH: `${directory.path}:${process.env.PATH}`, XDG_CACHE_HOME: directory.path }, encoding: 'utf8' as const, timeout: 30000 };
  writeFileSync(mode, 'fail');
  const refused = directory.run(args.slice(1), options);
  expect(refused.status).toBe(2);
  expect(refused.stdout).toBe('');
  expect(refused.stderr).toBe(command === 'ci-status'
    ? 'GitHub rate limit: 0 left, resets 14:33\ngithub calls: 3 (writes 0) · REST 3 · GraphQL 0 · graphql points: 0\n'
    : 'GitHub GraphQL rate limit; retry the same command after 1s\ngithub calls: 1 (writes 0) · REST 0 · GraphQL 1 · graphql points: 0+unknown\n');
  writeFileSync(mode, 'success');
  const retry = directory.run(args.slice(1), options);
  expect(retry.status, retry.stderr).toBe(0);
  expect(retry.stderr).toMatch(/^github calls: \d+ \(writes \d+\) · REST \d+ · GraphQL \d+ · graphql points: \d+(?:\+unknown)?\n$/);
}, 35000);
