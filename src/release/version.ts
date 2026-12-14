export const repository = 'maddevsio/i247';

export function isReleaseBranch(ref: string): boolean {
  return /^release\/\d+\.\d+\.\d+-[a-f0-9]{12}$/u.test(ref);
}

const semver = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/u;

export function isReleaseTag(tag: string): boolean {
  return tag.startsWith('v') && semver.test(tag.slice(1));
}

function parts(version: string) {
  if (!semver.test(version)) {
    throw new Error(`Expected a stable SemVer version x.y.z, received ${version}`);
  }
  return version.split('.').map(BigInt);
}

export function releaseVersion(baseline: string, tags: string[], override?: string) {
  if (override) {
    parts(override);
    return override;
  }
  const candidates = tags.filter(isReleaseTag).map(tag => tag.slice(1));
  const [major, minor, patch] = [baseline, ...candidates].map(parts).reduce((highest, candidate) => {
    const difference = candidate.findIndex((part, index) => part !== highest[index]);
    return difference >= 0 && candidate[difference] > highest[difference] ? candidate : highest;
  });
  return major === 0n ? `${major}.${minor}.${patch + 1n}` : `${major}.${minor + 1n}.0`;
}
