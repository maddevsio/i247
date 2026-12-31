import { finishCooperativeCreation, recordCooperativeCreation } from './cooperative-creation.js';
import { requireActiveRoute, requireIssueOwnership } from '../task/cooperative-ownership.js';
import { z } from 'zod';
import type { CliContext } from '../cli/input.js';
import { authorize } from '../config/authorization.js';
import { loadConfig } from '../config/file.js';
import { appLogin } from '../github/accounting.js';
import { observeDeliveryTarget } from '../github/delivery-target.js';
import { githubNumberSchema } from '../model/github-number.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { issueProtocolState } from '../publication/github-issue-records.js';
import { refusePendingPublication } from '../publication/github-body.js';
import { withIssueWriter } from '../publication/issue-writer.js';
import { githubExec } from '../github/process.js';
import { githubReadTimeoutMs, githubRichResponseByteLimit } from '../github/transport-limits.js';
import { github, githubPages, verifyBodyWriter } from './observation.js';

const titleLimit = 256;
const titleSchema = z.string().trim().min(1).max(titleLimit).regex(/^[^\r\n]+$/);
const branch = z.string().regex(/^[\w][\w./-]*$/);
const issueSchema = z.object({ number: githubNumberSchema, html_url: z.url(), state: z.literal('open'), body: z.string() });
const pullSchema = z.object({ number: githubNumberSchema, html_url: z.url(), title: z.string(), body: z.string(),
  user: z.object({ login: z.string() }), state: z.literal('open'), head: z.object({ ref: z.string(), repo: z.object({ full_name: z.string() }) }), base: z.object({ ref: z.string() }) });

export function createTaskPull({ values, output }: CliContext) {
  const config = loadConfig(values.config!);
  const actor = { role: values.role!, sessionId: values.session! };
  authorize(config, actor, 'github.update');
  authorize(config, actor, 'work.submit');
  const settings = config.githubReadiness;
  if (!settings) throw new VerbRefusal('Project has no GitHub readiness contract');
  const number = githubNumberSchema.parse(Number(values.issue));
  const head = branch.parse(values.head);
  const title = titleSchema.parse(values.title);
  const pull = withIssueWriter(settings.repository, number, () => {
    const labels = requireIssueOwnership(config.policy, settings.repository, number);
    requireActiveRoute(config.policy, labels, number);
    const root = `repos/${settings.repository}`;
    const issue = issueSchema.parse(github(`${root}/issues/${number}`));
    if (issue.number !== number || issue.html_url !== `https://github.com/${settings.repository}/issues/${number}`) throw new VerbRefusal('GitHub returned a different issue');
    const state = issueProtocolState({ taskSections: settings.taskSections, installation: config }, issue);
    const assignment = state?.assignment;
    if (!assignment?.active || assignment.role !== actor.role || assignment.sessionId !== actor.sessionId || !state?.execution?.startedAt || state.execution.assignmentId !== assignment.id) {
      throw new VerbRefusal('PR creation requires the active worker assignment and recorded start');
    }
    refusePendingPublication(state, undefined, actor);
    const base = observeDeliveryTarget(root, github, config.delivery.targetBranch).ref;
    verifyBodyWriter(settings);
    const writer = appLogin() ?? settings.bodyWriter;
    const body = `## Summary\n\nImplementation pending.\n\nCloses #${number}\n\n## Evidence\n\nPending.\n\n## Notes\n\nNone.\n\n## Final acceptance\n\nPending.\n`;
    const receipt = recordCooperativeCreation(config, state, actor, number, head, title);
    const candidate = findOrCreatePull(root, { head, base, title, body, writer });
    finishCooperativeCreation(config, state, receipt, candidate.number);
    return candidate;
  });
  output({ pr: pull.number, url: pull.html_url }, () => pull.html_url + '\n');
}

function findOrCreatePull(root: string, { head, base, title, body, writer }: { head: string; base: string; title: string; body: string; writer: string }) {
  const owner = root.split('/')[1];
  const query = new URLSearchParams({ state: 'all', head: `${owner}:${head}`, base });
  const existing = githubPages(`${root}/pulls?${query}`, pullSchema);
  if (existing.length > 1) throw new VerbRefusal('Several PRs already match the repository branch');
  const current = existing[0] ?? pullSchema.parse(JSON.parse(githubExec('gh', ['api', `${root}/pulls`, '--method', 'POST', '--input', '-'], {
    encoding: 'utf8', timeout: githubReadTimeoutMs, maxBuffer: githubRichResponseByteLimit, input: JSON.stringify({ head, base, title, body }),
  })));
  const repository = root.slice('repos/'.length);
  if (current.head.repo.full_name !== repository || current.head.ref !== head || current.base.ref !== base || current.title !== title || current.body !== body
    || current.user.login !== writer || current.html_url !== `https://github.com/${repository}/pull/${current.number}`) {
    throw new VerbRefusal('PR creation readback does not match the requested candidate and GitHub identity; inspect the PR');
  }
  return current;
}
