import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { configProblem } from './diagnostics.js';

export function readPromptFile(root: string, field: string, reference: string) {
  const expected = `A readable local UTF-8 file, absolute or relative to project root ${root}`;
  const example = 'prompts/coordinator-tick.md';
  if (!reference.trim() || /^[a-z][a-z0-9+.-]*:/i.test(reference)) {
    configProblem(field, `Invalid local file path ${JSON.stringify(reference)}`, expected, example);
  }
  const path = resolve(root, reference);
  try {
    if (statSync(path).isFile()) return { path, text: new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(path)) };
  } catch {
    // Filesystem and decoder messages may contain data outside the config diagnostics contract.
  }
  configProblem(field, `Cannot read UTF-8 prompt file at ${JSON.stringify(path)}`, expected, example);
}
