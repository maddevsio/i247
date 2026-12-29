import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { withGithubApp } from '../../src/github/accounting.js';
import { scenario } from '../fixtures/task-new-fixture.js';
import { z } from 'zod';
import { readGithubInput } from '../fixtures/input/github-request.js';
import { nativeRate } from '../fixtures/native-fixture.js';

const querySchema = z.object({ query: z.string() });

function readyObservation(s: ReturnType<typeof scenario>, personal: string, token: string,
  args: readonly string[] | undefined, options: { env?: NodeJS.ProcessEnv } | undefined) {
  if (args?.[1] === 'user') {
    expect(options?.env?.GH_TOKEN).not.toBe(token);
    return JSON.stringify({ login: personal });
  }
  if (args?.[1] === 'graphql' && readGithubInput(options, querySchema).query.includes('lastEditedAt')) {
    expect(options?.env?.GH_TOKEN).not.toBe(token);
    return JSON.stringify({ data: { rateLimit: nativeRate, repository: { issue: {
      body: s.description(), state: 'OPEN', lastEditedAt: '2026-11-10T19:59:59Z',
      timelineItems: { pageInfo: { hasPreviousPage: false, startCursor: null },
        nodes: [{ __typename: 'LabeledEvent', createdAt: '2026-11-10T20:00:00Z', label: { name: 'ready' }, actor: { login: personal } }] },
    } } } });
  }
  return null;
}

it.each(['unconfigured', 'trusted', 'untrusted', 'unexpected author'])('creates with bot and applies READY using gh when approvers are %s', async mode => {
  const s = scenario();
  const expectedApprover = s.config.githubReadiness!.bodyWriter;
  if (mode === 'trusted' || mode === 'untrusted') {
    s.config.githubReadiness!.trustedApprovers = [expectedApprover];
    writeFileSync(s.configPath, JSON.stringify(s.config));
  }
  const personal = mode === 'untrusted' ? 'untrusted' : expectedApprover;
  const service = s.gh.getMockImplementation()!;
  const bot = { login: 'fixture[bot]', token: randomUUID() };
  s.gh.mockImplementation((command, args, options) => {
    const reply = readyObservation(s, personal, bot.token, args, options);
    if (reply) return reply;
    if (args?.includes('PATCH')) expect(options?.env?.GH_TOKEN).not.toBe(bot.token);
    if (mode !== 'unexpected author' && args?.[1]?.endsWith('/issues') && args.includes('POST')) expect(options?.env?.GH_TOKEN).toBe(bot.token);
    const response = service(command, args, options);
    if (String(args?.[1]).endsWith('/issues/90')) {
      return JSON.stringify({ ...JSON.parse(String(response)) as object, user: { login: bot.login } });
    }
    return response;
  });
  if (mode === 'unexpected author') {
    expect(() => s.run()).toThrow('different GitHub identity owns the created issue');
    expect(s.issuePosts()).toHaveLength(1);
    return;
  }
  const create = () => withGithubApp(bot, () => s.run(['--state', 'ready']));
  if (mode === 'untrusted') {
    expect(create).toThrow('READY requires a trusted GitHub approver');
    expect(s.issuePosts()).toHaveLength(0);
    return;
  }
  await create();
  expect(s.issuePosts()).toHaveLength(1);
  expect(s.facts()?.requests[0].command?.githubWriter).toBe(bot.login);
  expect(s.output[0]).toContain('"label":"ready"');
});
