import { isReleaseTag, newerRelease } from '../../src/release/version.ts';

export function isReleaseBranch(ref: string): boolean {
  return /^release\/\d+\.\d+\.\d+-[a-f0-9]{12}$/u.test(ref);
}

export function releaseVersion(version: unknown, tags: string[], assertion?: string) {
  const guidance = 'Commit the selected unpublished stable version to package.json and package-lock.json on dev before release preparation';
  if (typeof version !== 'string' || !isReleaseTag(`v${version}`)) {
    throw new Error(`Expected a stable SemVer version x.y.z on dev. ${guidance}`);
  }
  if (assertion && assertion !== version) {
    throw new Error(`VERSION=${assertion} does not match pinned dev version ${version}. ${guidance}`);
  }
  if (tags.includes(`v${version}`)) throw new Error(`Release tag v${version} already exists. ${guidance}`);
  if (tags.some(tag => isReleaseTag(tag) && newerRelease(tag.slice(1), version))) {
    throw new Error(`Pinned dev version ${version} is below an existing stable tag. ${guidance}`);
  }
  return version;
}
