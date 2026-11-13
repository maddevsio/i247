/** Permanent own-repository alias only; unrelated repositories and URL suffixes stay distinct. */
export function repositoryAlias(value: string): string {
  return value.replace(/^(https:\/\/github\.com\/|git@github\.com:)?maddevsio\/project-24-7(?=\/|\.git$|$)/i, '$1maddevsio/i247');
}

/** Persisted local identity hashes must retain their original namespace (ADR i247-compatible-rename). */
export function repositoryStorageKey(value: string): string {
  return repositoryAlias(value).replace(/^maddevsio\/i247$/, 'maddevsio/project-24-7');
}

/** Normalize copies of prose/JSON for discovery; never rewrite the stored evidence. */
export function repositoryUrls(value: string): string {
  return value.replace(/https:\/\/github\.com\/[^\s"<>]+/gi, repositoryAlias);
}

/** Closing references are interpreted on a normalized copy, retaining original prose. */
export function closesIssue(body: string, repository: string, issue: number): boolean {
  return new RegExp(`\\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\\s+(?:https://github\\.com/${repositoryAlias(repository)}/issues/|#)${issue}\\b`, 'i').test(repositoryUrls(body));
}
