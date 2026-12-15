import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { runCli } from '../../src/cli/cli.js';
import { withGithubApp } from '../../src/github/accounting.js';
import { actors } from '../fixtures/fixture.js';
import { bodyTime, checkpointState, githubFixture } from '../fixtures/github-fixture.js';
import { githubBodySchema, readGithubInput } from '../fixtures/input/github-request.js';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));

it('opens and recovers an assigned PR using the scoped bot without making a second POST', async () => {
  const fixture = githubFixture();
  const config = join(fixture.config.root, 'factory.json');
  writeFileSync(config, JSON.stringify(fixture.config));
  const state = checkpointState(fixture.config, fixture.state());
  state.execution!.startedAt = bodyTime;
  fixture.setState(state);
  const gh = vi.mocked(execFileSync);
  const respond = gh.getMockImplementation()!;
  const bot = { login: 'fixture[bot]', token: 'fixture-installation-token' };
  const pull = { ...fixture.pull, user: { login: bot.login } };
  const existing: typeof pull[] = [];
  let wrongIssue = false;
  gh.mockImplementation((command, args, options) => {
    if (args?.[1]?.endsWith('/issues/8') && wrongIssue) return JSON.stringify(fixture.issues.get(11));
    if (args?.[1]?.includes('/pulls?')) return JSON.stringify(existing);
    if (args?.[1]?.endsWith('/pulls') && args.includes('POST')) {
      expect(options?.env?.GH_TOKEN).toBe(bot.token);
      Object.assign(pull, readGithubInput(options, githubBodySchema.extend({ title: githubBodySchema.shape.body })));
      existing.push(pull);
      return JSON.stringify(pull);
    }
    return respond(command, args, options);
  });
  const args = ['pr-create', '--config', config, '--issue', '8', '--head', 'feature/task', '--title', 'Open a fixture PR', '--role', 'implementer'];
  const output = vi.fn();
  await expect(async () => runCli([...args, '--session', 'different-worker'], output)).rejects.toThrow('active worker assignment');
  const create = () => runCli([...args, '--session', actors.implementer.sessionId], output);
  await withGithubApp(bot, create);
  await withGithubApp(bot, create);
  expect(output).toHaveBeenCalledWith(pull.html_url + '\n');
  expect(pull.body).toContain('Closes #8');
  expect(gh.mock.calls.filter(call => call[1]?.includes('POST'))).toHaveLength(1);
  await expect(async () => create()).rejects.toThrow('readback does not match');
  existing.push(pull);
  await expect(async () => withGithubApp(bot, create)).rejects.toThrow('Several PRs');
  existing.pop();
  wrongIssue = true;
  await expect(async () => create()).rejects.toThrow('different issue');
  wrongIssue = false;
  pull.body = pull.body.replace('Closes #8', 'Closes #11');
  await expect(async () => withGithubApp(bot, create)).rejects.toThrow('readback does not match');
  delete fixture.config.githubReadiness;
  writeFileSync(config, JSON.stringify(fixture.config));
  await expect(async () => create()).rejects.toThrow('no GitHub readiness contract');
});
