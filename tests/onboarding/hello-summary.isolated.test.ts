import '../fixtures/onboarding/startup-mocks.js';
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { runCli } from '../../src/cli/cli.js';
import { probe } from '../../src/onboarding/process.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';

function githubReplies(scenario: string) {
  const replies: Record<string, unknown> = {
    'repo view --json nameWithOwner,defaultBranchRef': { nameWithOwner: 'team/project', defaultBranchRef: { name: 'main' } },
    'api --paginate --slurp repos/team/project/actions/workflows': [{ workflows: [{ path: '.github/workflows/hosted.yaml' }] }],
    'api repos/team/project/branches/main': { protected: true, protection: { required_status_checks: { contexts: ['classic'] } } },
    'api --paginate --slurp repos/team/project/rules/branches/main': [[{ type: 'required_status_checks', parameters: {
      required_status_checks: [{ context: 'ruleset' }],
    } }]],
  };
  const branch = 'api repos/team/project/branches/main';
  const rules = 'api --paginate --slurp repos/team/project/rules/branches/main';
  if (scenario === 'unprotected') {
    replies[branch] = { protected: false };
    replies[rules] = [[{ type: 'pull_request' }]];
  }
  if (scenario === 'malformed row on another page') (replies[rules] as unknown[][]).push([null]);
  if (scenario === 'malformed rules') replies[rules] = [[{ type: 'required_status_checks' }]];
  if (scenario === 'partial protection') replies[branch] = { protected: true };
  if (scenario === 'unreadable rules') replies[rules] = [null];
  if (scenario === 'unreadable protection') replies[branch] = undefined;
  if (scenario === 'unreadable sources') {
    replies[branch] = undefined;
    replies[rules] = undefined;
  }
  if (scenario === 'missing default branch') replies['repo view --json nameWithOwner,defaultBranchRef'] = {
    nameWithOwner: 'team/project', defaultBranchRef: null,
  };
  return replies;
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

async function hello(config: string, format: 'json' | 'text') {
  const output: string[] = [];
  await runCli(['hello', '--config', config, '--format', format], line => output.push(line));
  return output.join('');
}

const classicGap = 'classic branch protection could not be verified';
const rulesGap = 'ruleset checks could not be fully verified';
const expectedChecks: Record<string, string> = {
  hosted: 'classic, ruleset', unprotected: 'none observed in branch rules',
  'malformed row on another page': `classic, ruleset (incomplete: ${rulesGap})`,
  'malformed rules': `classic (incomplete: ${rulesGap})`,
  'unreadable rules': `classic (incomplete: ${rulesGap})`,
  'partial protection': `ruleset (incomplete: ${classicGap})`,
  'unreadable protection': `ruleset (incomplete: ${classicGap})`,
  'unreadable sources': `unknown (incomplete: ${classicGap}; ${rulesGap})`,
};

it.each([
  'hosted', 'offline', 'empty checkout', 'unprotected', 'malformed rules',
  'partial protection', 'unreadable rules', 'unreadable protection', 'unreadable sources', 'missing default branch',
  'malformed row on another page',
])('summarizes first delivery through hello with %s evidence', async scenario => {
  const checks = expectedChecks[scenario] ?? 'unknown';
  const fixture = temporaryDirectory('hello-summary-');
  const config = join(fixture.path, 'i247.yaml');
  const workflows = join(fixture.path, '.github/workflows');
  if (scenario !== 'empty checkout') {
    mkdirSync(workflows, { recursive: true });
    writeFileSync(join(workflows, 'local.yaml'), 'jobs: {unrequired: {}}');
    mkdirSync(join(workflows, 'directory.yml'));
    writeFileSync(join(workflows, 'notes.txt'), 'not a workflow');
  }
  writeFileSync(join(fixture.path, 'codex'), '', { mode: 0o755 });
  vi.stubEnv('PATH', scenario === 'empty checkout' ? undefined : fixture.path);
  const before = readdirSync(fixture.path, { recursive: true }).sort();
  const replies = githubReplies(scenario);
  vi.mocked(probe).mockImplementation((command, args) => {
    if (command === 'git' && args.includes('--show-toplevel')) return fixture.path;
    if (command === 'git' && args.includes('symbolic-ref')) return scenario === 'missing default branch' ? undefined : 'origin/main';
    if (command === 'gh') {
      if (scenario === 'empty checkout') return undefined;
      expect(Object.keys(replies)).toContain(args.join(' '));
      return scenario === 'offline' ? '{' : JSON.stringify(replies[args.join(' ')]);
    }
    return undefined;
  });
  try {
    const report = JSON.parse(await hello(config, 'json')) as { route: string; next: string; steps: string[] };
    const human = await hello(config, 'text');
    expect(report.route).toBe('setup');
    expect(report.next).toBe(`i247 setup --config '${config}'`);
    for (const step of report.steps) expect(human).toContain(step);
    expect(human).toContain(scenario === 'empty checkout' ? 'Workflows: none observed' : '.github/workflows/local.yaml');
    const checkLine = `Required checks: ${checks}`;
    expect(report.steps).toContain(checks === 'unknown' ? checkLine + ' (target branch rules could not be verified)' : checkLine);
    expect(human).not.toContain('unrequired');
    expect(human).toContain('pending owner approval');
    expect(readdirSync(fixture.path, { recursive: true }).sort()).toEqual(before);
  } finally {
    fixture.remove();
  }
});

it.each([
  'unavailable', 'matched', 'wrong provider', 'same model', 'unsupported effort',
  'ambiguous workspace', 'foreign workspace', 'archived workspace', 'bare workspace', 'other directory', 'truncated',
])('reports %s model evidence from a verified ADE', async scenario => {
  const ade = scenario === 'unavailable' ? 't3' : 'orca';
  const fixture = temporaryDirectory('hello-caller-');
  const config = join(fixture.path, 'i247.yaml');
  const cli = join(fixture.path, 'orca-ide');
  writeFileSync(cli, '#!/bin/sh\nprintf \'%s\\n\' \'{"ok":true,"result":{"agents":[{"id":"codex"}]}}\'\n', { mode: 0o755 });
  vi.stubEnv('T3CODE_THREAD_ID', ade === 't3' ? 'verified' : undefined);
  vi.stubEnv('ORCA_AGENT_SESSION_ID', ade === 'orca' ? 'verified' : undefined);
  vi.stubEnv('ORCA_TERMINAL_HANDLE', undefined);
  vi.stubEnv('ORCA_CLI_COMMAND', cli);
  vi.stubEnv('PATH', fixture.path);
  vi.mocked(probe).mockImplementation((command, args) => {
    if (args[0] === 'thread') return JSON.stringify({ thread: { threadId: 'verified', archived: false } });
    if (command !== cli) return undefined;
    if (args[0] === 'status') return JSON.stringify({ ok: true, result: {
      runtime: { state: 'ready', reachable: true }, caller: { live: true, orcaSessionId: 'verified' },
    } });
    if (args[0] === 'worktree') return JSON.stringify({ ok: true, result: { truncated: scenario === 'truncated', worktrees: Array.from({
      length: scenario === 'ambiguous workspace' ? 2 : 1,
    }, (_, index) => ({
      id: `workspace-${index}`, path: scenario === 'other directory' ? '/' : fixture.path,
      hostId: scenario === 'foreign workspace' ? 'remote' : 'local',
      isArchived: scenario === 'archived workspace', isBare: scenario === 'bare workspace',
    })) } });
    if (args[1] === 'models') return JSON.stringify({ ok: true, result: { agent: scenario === 'wrong provider' ? 'claude' : 'codex', models: [
      { id: scenario === 'same model' ? 'gpt-6.1-sol' : 'alternate', efforts: [{ value: scenario === 'unsupported effort' ? 'high' : 'medium' }] },
    ] } });
    expect(args).toEqual(['agent', 'send', '--environment', 'local', '--help']);
    return undefined;
  });
  try {
    const report = JSON.parse(await hello(config, 'json')) as { ade: string; steps: string[] };
    expect(report.ade).toBe(ade);
    expect(report.steps).toContain('Repository: unknown (no Git checkout)');
    expect(report.steps.join('\n')).toContain(scenario === 'matched' ? 'model availability alternate' : 'model availability unknown');
    expect(report.steps.join('\n')).toContain(scenario === 'matched' ? 'reviewer: codex/alternate' : 'no distinct usable model verified');
    if (scenario === 'matched') {
      const gap = 'Reviewer model: codex/alternate observed in the Orca workspace catalog; usability unverified (account and launch evidence unavailable)';
      expect(report.steps).toContain(gap);
      expect(await hello(config, 'text')).toContain(gap);
    }
    expect(readdirSync(fixture.path)).toEqual(['orca-ide']);
  } finally {
    fixture.remove();
  }
});
