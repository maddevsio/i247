import { readFileSync } from 'node:fs';
import { abbreviateCommitSha } from '../model/git-identity.ts';
import { repository } from './version.ts';

const repoUrl = `https://github.com/${repository}`;
const sourceLine = /^Source SHA: \[`[a-f0-9]{7}`\]\(https:\/\/github\.com\/maddevsio\/i247\/commit\/[a-f0-9]{40}\)/u;

type Context = { [key: string]: string | number | boolean | Context[] };
type Issue = { number: number; url: string; author: { login: string } | null };

export type Change = {
  title: string;
  number: number;
  url: string;
  sha: string;
  author: string | undefined;
  issues: Issue[];
  migration: string | undefined;
};

function render(template: string, context: Context): string {
  return template.replace(/\{\{#(\w+)\}\}([\s\S]*?)\{\{\/\1\}\}|\{\{(\w+)\}\}/gu,
    (_match, section: string, body: string, field: string | undefined) => {
      if (field) return String(context[field]);
      const value = context[section];
      if (Array.isArray(value)) return value.map(row => render(body, { ...context, ...row })).join('');
      return value ? render(body, context) : '';
    });
}

function linkedSource(sha: string) {
  return `Source SHA: [\`${abbreviateCommitSha(sha)}\`](${repoUrl}/commit/${sha})`;
}

export function publishedNotes(notes: string, sha: string) {
  return `Source SHA: ${sha}\n\n${notes.replace(sourceLine, linkedSource(sha))}`;
}

export function renderNotes(sha: string, changes: Change[]) {
  const template = readFileSync(new URL('../../.github/release-notes.md', import.meta.url), 'utf8');
  const mentions = new Map<string, string>();
  for (const change of changes) {
    for (const login of [change.author, ...change.issues.map(issue => issue.author?.login)]) {
      if (login) mentions.set(login.toLowerCase(), login);
    }
  }
  const migrations = changes.flatMap(change => change.migration ? [{ text: change.migration }] : []);
  const context = {
    source_short_sha: abbreviateCommitSha(sha),
    source_commit_url: `${repoUrl}/commit/${sha}`,
    integration_short_sha: abbreviateCommitSha(sha),
    integration_commit_url: `${repoUrl}/commit/${sha}`,
    changes: changes.map(change => ({
      pr_title: change.title, pr_number: change.number, pr_url: change.url,
      merge_short_sha: abbreviateCommitSha(change.sha), merge_commit_url: `${repoUrl}/commit/${change.sha}`,
      issues: change.issues.map(({ number, url }) => ({ number, url })),
    })),
    has_migration_entries: migrations.length > 0,
    migration_entries: migrations,
    has_contributors: mentions.size > 0,
    contributor_mentions: [...mentions.values()].map(login => `@${login}`).join(', '),
  };
  return `${render(template.replace(/^(\{\{[#/]\w+\}\})\n/gmu, '$1'), context).replace(/\n{3,}/gu, '\n\n').trimEnd()}\n`;
}
