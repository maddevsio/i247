import { z } from 'zod';

const objectMapping = z.record(z.string(), z.unknown());

export function readJsonMapping(source: string) {
  return objectMapping.parse(JSON.parse(source));
}
