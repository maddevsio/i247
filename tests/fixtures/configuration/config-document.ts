import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { z } from 'zod';

const yamlMapping = z.record(z.string(), z.unknown());

export function readConfigDocument(path: string) {
  return yamlMapping.parse(parse(readFileSync(path, 'utf8')));
}

export function configWithGithubVariables(path: string): Record<string, unknown> {
  return { ...readConfigDocument(path), operational: { driver: 'github-variables' } };
}
