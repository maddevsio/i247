import * as crypto from 'node:crypto';
import { z } from 'zod';
import { boardPull } from '../board/board-graphql-schema.js';
import { readBodyState } from '../publication/github-body.js';
import { githubCompleteConnection as connection } from '../github/github-graphql-pagination.js';
import { requirementsText } from '../cli/markdown-source.js';
import type { PrObservation, ReadinessConfig } from '../pr/pr-observation.js';
const review = z.object({ url: z.string(), state: z.string(), author: z.object({ login: z.string() }), commit: z.object({ oid: z.string() }) });
const check = z.object({ url: z.string(), name: z.string(), status: z.string(), conclusion: z.string().nullable() }).passthrough();
const suite = z.object({ app: z.object({ slug: z.string() }), checkRuns: connection(check) }).passthrough();
const commit = z.object({ oid: z.string(), checkSuites: connection(suite) }).passthrough();
const issue = z.object({ number: z.number(), body: z.string(), url: z.string() });
const comparison = z.object({ behindBy: z.int().nonnegative(), headTarget: z.object({ oid: z.string() }) });

const deliverySnapshotSchema = z.object({ viewer: z.object({ login: z.string() }), repository: z.object({ issue,
    defaultBranchRef: z.object({ compare: comparison }),
    pullRequest: z.object({ labels: connection(z.object({ name: z.string() })), reviews: connection(review), headRepository: z.object({ nameWithOwner: z.string() }),
      commits: connection(z.object({ commit })) }).passthrough(),
  }) });

export function requireDeliveryWriter(settings: ReadinessConfig, login: string) {
  if (login !== settings.bodyWriter) throw new Error('Authenticated account is not the configured sole body writer');
}

export function decodeDeliverySnapshot(settings: ReadinessConfig, pr: number, payload: unknown) {
  const data = deliverySnapshotSchema.parse(payload);
  requireDeliveryWriter(settings, data.viewer.login);
  const repository = data.repository;
  const pull = boardPull.parse(repository.pullRequest);
  if (pull.number !== pr || repository.issue.number !== settings.issue) throw new Error('GitHub returned a different delivery candidate');
  const head = repository.pullRequest.commits.nodes.at(-1)!.commit;
  if (head.oid !== pull.head.sha || repository.defaultBranchRef.compare.headTarget.oid !== pull.head.sha) throw new Error('Delivery snapshot head changed; retry deliver');
  const body = repository.issue.body;
  const metadata = readBodyState(body, repository.issue.url, settings.taskSections);
  const facts: PrObservation = { pull, behind: repository.defaultBranchRef.compare.behindBy,
    issueBodyHash: crypto.createHash('sha256').update(body).digest('hex'),
    metadata: metadata && crypto.createHash('sha256').update(requirementsText(body, settings.taskSections)).digest('hex') === metadata.requirements.hash ? metadata : null,
    checks: head.checkSuites.nodes.flatMap(row => row.checkRuns.nodes.map(c => ({ id: numericUrlId(c.url), name: c.name, head_sha: head.oid,
      status: c.status.toLowerCase(), conclusion: c.conclusion?.toLowerCase() ?? null, html_url: c.url, app: row.app }))).sort((a, b) => a.id - b.id),
    reviews: repository.pullRequest.reviews.nodes.map(r => ({ id: numericUrlId(r.url), commit_id: r.commit.oid, state: r.state, user: r.author, html_url: r.url })).sort((a, b) => a.id - b.id),
  };
  return { facts, issueBody: body, head: { ...pull.head, ref: pull.head.ref!, repo: { full_name: repository.pullRequest.headRepository.nameWithOwner } }, commit: head };
}

function numericUrlId(url: string) {
  const id = Number(/(\d+)$/.exec(url)?.[1]);
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error('GitHub evidence identity unavailable');
  return id;
}
