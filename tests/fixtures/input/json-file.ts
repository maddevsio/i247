import { onTestFinished } from 'vitest';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { temporaryDirectory } from '../temp-directory.js';

/** Real JSON file and cleanup shared by request, config and saved-report tests. */
export function jsonFileFixture(value: unknown) {
  const directory = temporaryDirectory('json-input-');
  const path = join(directory.path, 'value.json');
  const writeSource = (source: string) => writeFileSync(path, source);
  const write = (input: unknown) => writeSource(JSON.stringify(input));
  write(value);
  return { path, write, writeSource, remove: directory.remove };
}

export function testJsonFile(value: unknown) {
  const fixture = jsonFileFixture(value);
  onTestFinished(fixture.remove);
  return fixture;
}
