import * as githubProcess from '../../src/github/github-process.js';
import { replaceBodyState } from '../../src/publication/github-body.js';
import { canonicalState, canonicalText } from '../fixtures/github-fixture.js';
import * as ci from '../../src/ci/workflow-ci.js';
import * as publication from '../../src/cli/verb-publication.js';
import * as github from '../../src/pr/pr-observation.js';
import * as admission from '../../src/task/workflow-task-admission.js';
import { requireReleasedWriter } from '../../src/task/writer-release.js';
import { publishRecoveredDecision } from '../../src/publication/workflow-decisions.js';
import * as processes from 'node:child_process';
import { mkdirSync, readFileSync, readlinkSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { stringify } from 'yaml';
import * as native from '../../src/runtime/cli-command.js';
import { workflowDatabasePath } from '../../src/config/state/workflow-migrations.js';
import { runCli } from '../../src/cli/cli.js';
import { activateRuntime } from '../../src/runtime/harness-runtime.js';
import { readWorkflowTaskState, stopManagement } from '../../src/runtime/management-state.js';
import { recordFixtureQueuedRecovery, recordFixtureWorkflowCandidate, selectFixtureDecisionRoles } from '../fixtures/onboarding/workflow-decisions.js';
import { withStartupFixture } from '../fixtures/onboarding/startup.js';

vi.mock('node:child_process', { spy: true });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

const sha = 'a'.repeat(40);
const revision = { base: 'b'.repeat(40), tested: 'c'.repeat(40) };
const reviewUrl = 'https://github.com/team/target/pull/17#issuecomment-1';

async function recoveryFixture(action: (fixture: Awaited<ReturnType<typeof prepareRecovery>>) => Promise<void>, queued = false) {
  await withStartupFixture(async ({ config, path, root }) => {
    await action(await prepareRecovery(config, path, root, queued));
  });
}

async function prepareRecovery(config: Parameters<typeof selectFixtureDecisionRoles>[0], path: string, root: string, queued: boolean) {
  const contract = selectFixtureDecisionRoles(config, { issue: 878, environment: 'fixture', project: 't3-project', scopeLabel: 'Approved' });
  const selection = {
    runId: 'parent', issue: 878, requirements: 'scope',
    worker: { threadId: 'implementer', environment: 'fixture' },
    candidate: { pr: 17, head: sha, repository: contract.repository },
  };
  const { key, assignment, candidate } = queued
    ? await recordFixtureQueuedRecovery(config, path, root, selection)
    : await recordFixtureWorkflowCandidate(config, path, selection);
  writeFileSync(path, stringify(config));

  const release = join(root, 'release-legacy'), previous = join(root, 'previous');
  const launcher = join(release, 'bin', 'i247.mjs');
  vi.stubEnv('HARNESS_RUNTIME', root);
  mkdirSync(join(release, 'bin'), { recursive: true });
  writeFileSync(launcher, '');
  writeFileSync(join(release, '.exact-ci-decisions'), 'exact-ci\n');
  writeFileSync(join(release, '.verified-runtime.json'), JSON.stringify({ sha }));
  symlinkSync(release, join(root, 'current'));
  for (const label of ['second', 'third']) activateRuntime(root, candidate => {
    writeFileSync(join(candidate, '.exact-ci-decisions'), 'exact-ci\n');
    return label;
  }, () => {});
  const runtime = await mockNativeRecovery(path, launcher, release, root, queued);
  const output = vi.fn<(value: string) => void>();
  const args = ['start', '--mode', 'recover-decision', '--config', path, '--issue', '878', '--pr', '17', '--sha', sha, '--format', 'json'];
  const recover = (flags = args) => runCli(flags, output);
  const refuse = (message: string, flags = args) => expect(recover(flags)).rejects.toThrow(message);
  const publish = mockDecisionPublication(assignment);
  return { recover, refuse, args, config, key, output, runtime, previous, legacy: release, root, path, assignment, candidate, publish };
}

function mockDecisionPublication(assignment: Awaited<ReturnType<typeof recordFixtureWorkflowCandidate>>['assignment']) {
  vi.spyOn(admission, 'assignWorkflowTask').mockResolvedValue(assignment);
  vi.spyOn(ci, 'checkWorkflowCi').mockResolvedValue({
    status: 'success', reason: 'verified', ...revision, run: 'run', runId: 1,
    wait: false, waitMs: 1000, waitMaxMs: 1000, timeoutMs: 1000, attempts: 1, rework: null, retryable: false,
  });
  vi.spyOn(github, 'verifyBodyWriter').mockReturnValue(undefined);
  const read = vi.spyOn(github, 'github');
  return vi.spyOn(publication, 'reconcileDecisionComment').mockImplementation(async (settings, _pr, head, verdict, notes, request, marker = 'Review') => {
    const body = publication.decisionCommentBody(head, verdict, notes, request, marker);
    read.mockReturnValue({ html_url: reviewUrl, body, user: { login: settings.bodyWriter }, created_at: '2026-03-01T00:00:00Z' });
    return reviewUrl;
  });
}

async function mockNativeRecovery(path: string, launcher: string, release: string, root: string, queued: boolean) {
  const initial = {
    status: 'paused', suffix: queued ? 'review-1' : 'review', childParent: 'parent', systemRole: 'system', head: sha, threadId: 'reviewer', environmentId: null as string | null,
    briefingRead: true, briefingEnvironment: null as string | null, briefingText: '', dirty: false, revision: sha,
  };
  const statePath = join(root, 'steps.json');
  writeFileSync(statePath, JSON.stringify(initial));
  const { spawnSync } = await vi.importActual<typeof processes>('node:child_process');
  vi.spyOn(processes, 'spawnSync').mockImplementation((file, args, options) => {
    if (options?.cwd !== release && options?.cwd !== process.cwd()) return spawnSync(file, args, options);
    const status = read().dirty ? ' M src/runtime.ts' : '';
    const stdout = Array.isArray(args) && args[0] === 'rev-parse' ? read().revision : status;
    return { status: 0, stdout } as ReturnType<typeof spawnSync>;
  });
  const text = `Read AGENTS.md and use Node.js to run the i247 launcher at ${JSON.stringify(launcher)} with arguments briefing --role reviewer --issue 878 --config ${JSON.stringify(path)} --section all.`;
  const fixture = new URL('./fixtures/workflow-recovery-process.mjs', import.meta.url);
  vi.spyOn(native, 'cliCommand').mockReturnValue([process.execPath, fixture.pathname, statePath, JSON.stringify({ text, revision })]);
  const read = () => JSON.parse(readFileSync(statePath, 'utf8')) as typeof initial;
  const edit = (changes: Partial<typeof initial>) => writeFileSync(statePath, JSON.stringify({ ...read(), ...changes }));
  return { read, edit };
}

it('recovers and deduplicates the original decision after two rotations without changing activation', async () => {
  await recoveryFixture(async ({ recover, refuse, runtime, root, previous, output, config, path, publish }) => {
    const database = new (process.getBuiltinModule('node:sqlite').DatabaseSync)(workflowDatabasePath(config));
    try {
      database.exec(`
        ALTER TABLE management_run DROP COLUMN launch_key;
        ALTER TABLE management_stop DROP COLUMN restart_key;
        DROP TABLE workflow_runtime_pin;
        UPDATE workflow_schema SET revision = 8;
      `);
    }
    finally { database.close(); }
    const saved = readlinkSync(previous), current = readlinkSync(join(root, 'current'));
    const write = publish.getMockImplementation()!;
    publish.mockImplementationOnce((...args) => {
      expect(readlinkSync(previous)).toBe(saved);
      expect(() => requireReleasedWriter(false, path)).toThrow('Live writes require a verified release');
      return write(...args);
    });
    await recover();
    await recover();
    expect(JSON.parse(output.mock.lastCall![0])).toEqual({ run: 'child', approved: false, publication: reviewUrl });
    expect(readlinkSync(join(root, 'current'))).toBe(current);
    expect(readlinkSync(previous)).toBe(saved);
    expect(readWorkflowTaskState(config, path, 878)?.decisions[0]?.publication).toBe(reviewUrl);
    runtime.edit({ status: 'completed' });
    await refuse('no paused decision checkpoint');
    expect(publish).toHaveBeenCalledTimes(1);
  });
});

it('recovers the numbered checkpoint of the recorded queue child and rejects a foreign child or parent pin', async () => {
  await recoveryFixture(async ({ recover, refuse, runtime, config, key, publish, output, assignment, candidate, path }) => {
    for (const run of ['parent/issue-879', 'parent/issue-0878']) {
      await expect(publishRecoveredDecision(path, { ...assignment, run }, candidate)).rejects.toThrow('recorded legacy assignment');
    }
    const observe = vi.mocked(ci.checkWorkflowCi);
    const current = await observe(path, assignment, candidate, false);
    observe.mockResolvedValueOnce({ ...current, base: 'd'.repeat(40) });
    await refuse('does not identify the current exact CI revision');
    expect(publish).not.toHaveBeenCalled();
    runtime.edit({ childParent: 'foreign' });
    await refuse('does not belong');
    runtime.edit({ childParent: 'parent' });
    await recover();
    await recover();
    expect(JSON.parse(output.mock.lastCall![0])).toMatchObject({ run: 'child', publication: reviewUrl });
    const db = new (process.getBuiltinModule('node:sqlite').DatabaseSync)(workflowDatabasePath(config));
    try {
      const verifyAssignment = () => expect(publishRecoveredDecision(path, assignment, candidate)).rejects.toThrow('recorded legacy assignment');
      db.exec("UPDATE workflow_queue_task SET parent = 'foreign'");
      await verifyAssignment();
      const { revision } = db.prepare('SELECT revision FROM workflow_schema').get()!;
      db.exec("UPDATE workflow_queue_task SET parent = 'parent'; UPDATE workflow_schema SET revision = 7");
      await verifyAssignment();
      db.prepare('UPDATE workflow_schema SET revision = ?').run(revision);
      db.prepare('UPDATE workflow_runtime_pin SET source = ?, sha = ? WHERE operation = ?').run('/other/release', sha, key);
    } finally { db.close(); }
    await refuse('without a runtime pin');
    await stopManagement(config, key);
    await refuse('STOP is active');
    expect(publish).toHaveBeenCalledOnce();
  }, true);
});

it('refuses untrusted briefing evidence, a different candidate and STOP', async () => {
  await recoveryFixture(async ({ refuse, runtime, config, key, publish }) => {
    runtime.edit({ systemRole: 'user' });
    await refuse('unique original release');
    runtime.edit({ systemRole: 'system', head: 'b'.repeat(40) });
    await refuse('does not identify the candidate head');
    await stopManagement(config, key);
    await refuse('STOP is active');
    expect(publish).not.toHaveBeenCalled();
  });
});

it('requires a selected installation, exact candidate and matching native decision thread', async () => {
  await recoveryFixture(async ({ recover, refuse, path, config, args, runtime }) => {
    await refuse('Select the existing workflow installation', ['start', '--mode', 'recover-decision']);
    writeFileSync(path, stringify({ ...config, t3: undefined }));
    await refuse('requires a configured T3 installation');
    writeFileSync(path, stringify(config));
    const wrongPr = args.map(value => value === '17' ? '18' : value);
    await refuse('requires the recorded issue, PR and exact candidate head', wrongPr);
    runtime.edit({ briefingEnvironment: 'foreign', environmentId: 'foreign' });
    await refuse('another environment');
    runtime.edit({ briefingEnvironment: 'fixture', environmentId: 'fixture' });
    await recover(args.slice(0, -2));
  });
});

it('rejects an unrelated briefing path and any unverifiable legacy source', async () => {
  await recoveryFixture(async ({ refuse, path, legacy, runtime }) => {
    runtime.edit({ briefingText: `Read AGENTS.md and use Node.js to run the i247 launcher at "/tmp/release-other/bin/i247.mjs" with arguments briefing --role reviewer --issue 878 --config ${JSON.stringify(path)} --section all.` });
    await refuse('does not point to a retained release');
    runtime.edit({ briefingText: '' });
    const policy = join(legacy, '.exact-ci-decisions');
    rmSync(policy);
    await refuse('predates exact-CI decision receipts');
    writeFileSync(policy, '');
    runtime.edit({ dirty: true });
    await refuse('fails retained source verification');
  });
});

it('denies unrelated runs and existing pins before granting recovery', async () => {
  await recoveryFixture(async ({ refuse, config, path, assignment, candidate, key, publish }) => {
    await expect(publishRecoveredDecision(path, { ...assignment, run: 'unrelated' }, candidate))
      .rejects.toThrow('recorded legacy assignment');
    const database = new (process.getBuiltinModule('node:sqlite').DatabaseSync)(workflowDatabasePath(config));
    try { database.prepare('UPDATE workflow_runtime_pin SET source = ?, sha = ? WHERE operation = ?').run('/other/release', sha, key); }
    finally { database.close(); }
    await refuse('recorded legacy assignment');
    expect(publish).not.toHaveBeenCalled();
  });
});

it('rechecks the T3 receipt and retained revision before writing', async () => {
  await recoveryFixture(async ({ refuse, runtime, legacy, publish }) => {
    runtime.edit({ briefingRead: false });
    await refuse('no confirmed briefing');
    runtime.edit({ briefingRead: true, threadId: 'other' });
    await refuse('paused decision receipt on the briefed thread');
    runtime.edit({ threadId: 'reviewer' });
    const observe = vi.mocked(ci.checkWorkflowCi);
    const observation = await observe('', {} as never, {} as never, false);
    observe.mockImplementationOnce(async () => {
      runtime.edit({ head: 'b'.repeat(40) });
      return observation;
    });
    await refuse('checkpoint changed');
    runtime.edit({ head: sha });
    observe.mockImplementationOnce(async () => {
      const changed = 'd'.repeat(40);
      writeFileSync(join(legacy, '.verified-runtime.json'), JSON.stringify({ sha: changed }));
      runtime.edit({ revision: changed });
      return observation;
    });
    await refuse('revision changed');
    observe.mockImplementationOnce(async () => {
      const moved = legacy + '-moved';
      renameSync(legacy, moved);
      symlinkSync(moved, legacy);
      return observation;
    });
    await refuse('revision changed');
    expect(publish.mock.calls).toEqual([]);
  });
});

it('requires the recoverer itself to be the current verified runtime on live configurations', async () => {
  await recoveryFixture(async ({ refuse, config, path, root }) => {
    config.githubReadiness!.testFixture = false;
    writeFileSync(path, stringify(config));
    const slot = join(root, 'current');
    await refuse('requires the current verified runtime');
    rmSync(slot);
    symlinkSync(process.cwd(), slot);
    await refuse('fails retained source verification');
  });
});

it('reconciles the recovered comment while preserving an unrelated stale issue-body receipt', async () => {
  await recoveryFixture(async ({ recover, config, publish }) => {
    publish.mockRestore();
    const state = canonicalState(878);
    state.issue = 'https://github.com/team/target/issues/878';
    state.requests.push({
      id: 'unrelated-pending', digest: 'd'.repeat(64),
      publication: { pr: 18, sha: 'd'.repeat(40), workCycle: 1, status: 'pending', error: null },
    });
    const issueBody = replaceBodyState(canonicalText, state);
    let body: string | undefined;
    const account = { login: 'writer' };
    const issueEndpoint = 'repos/team/target/issues/878';
    const githubRead = vi.mocked(github.github).mockImplementation((endpoint, update) => {
      if (endpoint === issueEndpoint && !update) return { body: issueBody };
      if (endpoint.endsWith('/pulls/18')) return { head: { sha }, state: 'open', merged: false };
      if (endpoint.endsWith('/pulls/17')) return { head: { sha }, state: 'open', merged: false };
      if (endpoint === 'user') return account;
      if (endpoint.endsWith('/comments/1')) return { html_url: reviewUrl, body, user: account, created_at: '2026-03-01T00:00:00Z' };
      throw new Error(`Unexpected GitHub request ${endpoint}`);
    });
    vi.spyOn(github, 'githubPages').mockImplementation(() => body ? [{ html_url: reviewUrl, body, user: account }] as never[] : []);
    const transport = vi.spyOn(githubProcess, 'githubExec').mockImplementation((_file, args, options) => {
      expect(args).toEqual(['api', 'repos/team/target/issues/17/comments', '--method', 'POST', '--input', '-']);
      body = (JSON.parse(String(options?.input)) as { body: string }).body;
      return '';
    });
    await recover();
    const database = new (process.getBuiltinModule('node:sqlite').DatabaseSync)(workflowDatabasePath(config));
    try { database.exec('UPDATE workflow_revision_decision SET publication = NULL'); }
    finally { database.close(); }
    await recover();
    expect(transport).toHaveBeenCalledOnce();
    expect(githubRead.mock.calls.some(([endpoint]) => endpoint === issueEndpoint || endpoint.endsWith('/pulls/18'))).toBe(false);
  });
});

it.each([
  { changed: 'STOP', sql: 'INSERT INTO management_stop (id, stopped) VALUES (1, 1)', refusal: 'STOP is active' },
  { changed: 'pin', sql: "UPDATE workflow_runtime_pin SET source = '/other/release', sha = 'wrong'", refusal: 'without a runtime pin' },
  { changed: 'checkpoint', sql: 'SELECT 1', refusal: 'checkpoint changed' },
])('refuses a recovered comment when $changed changes during lookup', async ({ changed, sql, refusal }) => {
  await recoveryFixture(async ({ refuse, config, runtime, publish }) => {
    publish.mockRestore();
    vi.mocked(github.github).mockImplementation(endpoint => endpoint === 'user' ? { login: 'writer' } : { head: { sha } });
    vi.spyOn(github, 'githubPages').mockImplementationOnce(() => {
      const db = new (process.getBuiltinModule('node:sqlite').DatabaseSync)(workflowDatabasePath(config));
      try { db.exec(sql); } finally { db.close(); }
      if (changed === 'checkpoint') runtime.edit({ head: 'b'.repeat(40) });
      return [];
    });
    const write = vi.spyOn(githubProcess, 'githubExec');
    await refuse(refusal);
    expect(write).not.toHaveBeenCalled();
  });
});
