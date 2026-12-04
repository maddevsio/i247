import { z } from 'zod';
import { defaultMetadataBudgetBytes } from '../github/body-budget.js';
import { repositoryAlias } from '../github/repository-alias.js';
import { githubNumberSchema } from '../model/github-number.js';
import { sha256DigestSchema } from '../model/sha256-digest.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { snapshotHash } from './github-requirements.js';

export const snapshotPointer = z.strictObject({
  algorithm: z.literal('sha256'),
  hash: sha256DigestSchema,
  bytes: z.int().positive().max(defaultMetadataBudgetBytes),
  commentId: githubNumberSchema,
});

const snapshotComment = z.object({
  id: githubNumberSchema,
  issue_url: z.url(),
  body: z.string(),
  user: z.object({ login: z.string() }),
});

type SnapshotPointer = z.infer<typeof snapshotPointer>;

export function issueSnapshotReader(repository: string, issue: number, author: string, get: (endpoint: string) => unknown) {
  const endpoint = `repos/${repository}/issues`;
  const issueUrl = `https://api.github.com/repos/${repositoryAlias(repository)}/issues/${issue}`;
  const resolved = new Map<string, { pointer: SnapshotPointer; snapshot: string }>();

  return (pointer: SnapshotPointer) => {
    const previous = resolved.get(pointer.hash);
    if (previous && (previous.pointer.commentId !== pointer.commentId || previous.pointer.bytes !== pointer.bytes)) {
      throw new VerbRefusal(`Conflicting requirements snapshot pointers for ${pointer.hash}`);
    }
    const snapshot = previous?.snapshot ?? fetchSnapshot(pointer, endpoint, issueUrl, author, get);
    resolved.set(pointer.hash, { pointer, snapshot });
    return { algorithm: pointer.algorithm, hash: pointer.hash, snapshot };
  };
}

function fetchSnapshot(pointer: SnapshotPointer, endpoint: string, issueUrl: string, author: string, get: (endpoint: string) => unknown) {
  try {
    const comment = snapshotComment.parse(get(`${endpoint}/comments/${pointer.commentId}`));
    const header = `<!-- project-24-7:requirements-snapshot:v1 ${pointer.hash} -->\n\n**Recorded requirements snapshot**\n\n`;
    if (comment.id !== pointer.commentId || normalizeIssueUrl(comment.issue_url) !== issueUrl.toLowerCase() ||
      comment.user.login.toLowerCase() !== author.toLowerCase() || !comment.body.startsWith(header)) {
      throw new Error('Comment identity, author or snapshot marker does not match');
    }
    const snapshot = comment.body.slice(header.length);
    if (Buffer.byteLength(snapshot, 'utf8') !== pointer.bytes || snapshotHash(snapshot) !== pointer.hash) {
      throw new Error('Snapshot bytes do not match the pointer');
    }
    return snapshot;
  } catch (cause) {
    throw new VerbRefusal(`Requirements snapshot ${pointer.hash} is unavailable or invalid (comment ${pointer.commentId})`, { cause });
  }
}

function normalizeIssueUrl(url: string) {
  return url.replace(/^(https:\/\/api\.github\.com\/repos\/)([^/]+\/[^/]+)(\/issues\/\d+)$/i,
    (_match, prefix: string, repo: string, path: string) => prefix + repositoryAlias(repo) + path).toLowerCase();
}
