/** Permanent own-repository alias only; unrelated repositories and URL suffixes stay distinct. */
export function repositoryAlias(value: string): string {
  return value.replace(/^(https:\/\/github\.com\/|git@github\.com:)?maddevsio\/project-24-7(?=\/|\.git$|$)/i, '$1maddevsio/i247');
}

/** Persisted local identity hashes must retain their original namespace (ADR 0026). */
export function repositoryStorageKey(value: string): string {
  return repositoryAlias(value).replace(/^maddevsio\/i247$/, 'maddevsio/project-24-7');
}
