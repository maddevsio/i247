import { nativeGithubFixture } from './native-github-fixture.js';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { beforeEach, vi } from 'vitest';
import { readTrackedConfig as loadConfig } from '../../src/config/tracked-config.js';
import { readinessForIssue } from '../../src/pr/pr-observation.js';
import { observeTask } from '../../src/task/task-observation.js';
import { taskStatus } from '../../src/task/task-status.js';
import { githubGraphqlInputSchema, readGithubInput } from './input/github-request.js';
import { testConfigFile } from './config-file.js';
import { issueInstallation } from './github-update/issue-installation.js';
import type { BodyState } from '../../src/publication/github-body.js';

export const observations: { labels: string[]; currentBody: string | null; nativeState: 'open' | 'closed'; records: ReturnType<typeof comment>[]; childRecords: Map<number, ReturnType<typeof comment>[]>; childBodies: Map<number, string> } = { labels: [], currentBody: undefined!, nativeState: undefined!, records: undefined!, childRecords: undefined!, childBodies: undefined! };

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
export const root = 'https://github.com/maddevsio/i247/issues/8';
export const now = '2026-11-10T20:10:00Z';
export const body = '## Outcome and problem\n\nBounded pilot requirements.\n';
export const digest = (text: string) => createHash('sha256').update(text).digest('hex');
export const requirements = { algorithm: 'sha256', hash: digest(body), snapshot: body };
const owner = { schemaVersion: 1, owner: 'github-pilot-worker', workCycle: 1 };
export const relation = { ...owner, assignmentRequestId: 'existing-assignment' };
export const assignment = { ...owner, kind: 'assignment', requestId: 'existing-assignment', issue: root, role: 'implementer', requirements };
export function comment(id: number, record: Record<string, unknown>, author = 'blitz-1306') {
  return { id, user: { login: author }, created_at: now, html_url: `${root}#issuecomment-${id}`,
    body: `<!-- project-24-7:${record.kind}:v1 -->\n\`\`\`json\n${JSON.stringify(record)}\n\`\`\`` };
}
export const progress = () => ({ ...relation, kind: 'worker-progress', requestId: 'own-progress', revision: 'a'.repeat(40),
  requirementsHash: requirements.hash,
  reason: 'Waiting for independent reviewer on PR16; task-status candidate under implementation.',
  next: 'github-pilot-worker supplies task-status candidate; supervisor routes reviewer.', trigger: 'Candidate gate and independent review reply',
  evidence: ['https://github.com/maddevsio/i247/pull/16'],
  slices: [{ issue: 11, phase: 'reported-complete', reason: 'Renderer shipped; review pending.', next: 'Await independent review reply.', trigger: 'Reviewer event' },
    { issue: 12, phase: 'implementing', reason: 'Read-only status under development; lifecycle not delivered.', next: 'Deliver read-only candidate.', trigger: 'Exact candidate gate' }] });
let config: ReturnType<typeof loadConfig>;
let path: string;
let installation: ReturnType<typeof issueInstallation>;
export const configPath = () => path;
export const settings = () => readinessForIssue(config.githubReadiness!, 8);
export function setFacts(state: BodyState, text: string) {
  observations.currentBody = text;
  installation.seed(state, text);
}
export function install() {
  const native = nativeGithubFixture('maddevsio/i247', () => observations.nativeState); for (const number of [8, 11, 12]) native.add(number);
  vi.mocked(execFileSync).mockImplementation((_cmd, args, options) => {
    if (args!.includes('graphql')) { const request = readGithubInput(options, githubGraphqlInputSchema); return JSON.stringify({ data: native.respond(request.query, request.variables) }); }
    const endpoint = args![1];
    if (endpoint.includes('/pulls/')) return JSON.stringify({ head: { sha: 'a'.repeat(40) }, state: 'open', merged: false });
    const number = Number(endpoint.match(/\/issues\/(\d+)/)![1]);
    if (endpoint.includes('/comments')) return JSON.stringify(number === 8 ? observations.records : observations.childRecords.get(number) ?? []);
    return JSON.stringify({ number, title: `Issue ${number}`, body: observations.childBodies.get(number) ?? observations.currentBody, html_url: `https://github.com/maddevsio/i247/issues/${number}`, updated_at: now,
      state: observations.nativeState, labels: observations.labels.map(name => ({ name })) });
  });
}
beforeEach(() => {
  ({ path } = testConfigFile());
  config = loadConfig(path);
  installation = issueInstallation(config);
  writeFileSync(path, JSON.stringify(config));
  observations.labels = ['ready']; observations.childRecords = new Map(); observations.childBodies = new Map(); observations.currentBody = body;
  observations.nativeState = 'open'; observations.records = [comment(1, assignment)];
  vi.mocked(execFileSync).mockReset();
  install();
});
export const status = () => taskStatus(observeTask(settings(), 8));
