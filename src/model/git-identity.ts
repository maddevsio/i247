export const mergeParentCount = 2;

const abbreviatedShaLength = 7;

export function abbreviateCommitSha(sha: string): string {
  return sha.slice(0, abbreviatedShaLength);
}
