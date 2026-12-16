export const repository = 'maddevsio/i247';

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
