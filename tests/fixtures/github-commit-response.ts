import recorded from './github-commit-response.json' with { type: 'json' };

// Read-only REST /repos/maddevsio/i247/commits/a5f2d8bbf982cd44fb39f05de2c93829ebe113fb.
// Preserve the recorded REST nesting while controlling commit identities and trees.
export function githubCommitResponse(sha: string, parents: string[], tree = recorded.commit.tree.sha) {
  return { ...recorded, sha, commit: { ...recorded.commit, tree: { ...recorded.commit.tree, sha: tree } }, parents: parents.map(sha => ({ sha })) };
}
