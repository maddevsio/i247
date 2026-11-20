const fieldsPerDiffEntry = 2;

export const configurationPaths = ['i247.yaml', 'i247.bootstrap.yaml'];

export function configurationPath(path: string): boolean {
  return configurationPaths.includes(path);
}

/** Read the complete NUL-delimited Git diff, including file types and modes. */
export function mergePaths(diff: string): string[] {
  if (!diff) return [];
  const fields = diff.split('\0');
  if (fields.pop() !== '' || fields.length % fieldsPerDiffEntry !== 0) throw new Error('Incomplete merge diff');
  const paths: string[] = [];
  for (let index = 0; index < fields.length; index += fieldsPerDiffEntry) {
    const path = fields[index + 1];
    const mode = /^:(000000|100644) (000000|100644) [a-f0-9]{40} [a-f0-9]{40} ([AMD])$/.exec(fields[index]);
    if (!path || !mode || (configurationPath(path) && mode[3] !== 'M')) throw new Error('Unclassified merge diff');
    paths.push(path);
  }
  return paths;
}
