const directive = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?):?\s+(?:https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/issues\/|([\w.-]+\/[\w.-]+)?#)([1-9]\d*)\b/giu;

export function closingIssueReferences(body: string, repository: string) {
  return Array.from(body.matchAll(directive), match => ({
    repository: (match[1] ?? match[2] ?? repository).toLowerCase(),
    number: match[3],
  }));
}
