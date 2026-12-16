export const repository = 'maddevsio/i247';

export function isReleaseBranch(ref: string): boolean {
  return /^release\/\d+\.\d+\.\d+-[a-f0-9]{12}$/u.test(ref);
}

const semver = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/u;

export function isReleaseTag(tag: string): boolean {
  return tag.startsWith('v') && semver.test(tag.slice(1));
}

function parts(version: string) {
  return version.split('.').map(BigInt);
}

export function newerRelease(version: string, baseline: string): boolean {
  return newerParts(parts(version), parts(baseline));
}

function newerParts(candidate: bigint[], baseline: bigint[]) {
  const difference = candidate.findIndex((part, index) => part !== baseline[index]);
  return difference >= 0 && candidate[difference] > baseline[difference];
}

export function releaseVersion(version: unknown, tags: string[], assertion?: string) {
  const guidance = 'Commit the selected unpublished stable version to package.json and package-lock.json on dev before release preparation';
  if (typeof version !== 'string' || !semver.test(version)) {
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
