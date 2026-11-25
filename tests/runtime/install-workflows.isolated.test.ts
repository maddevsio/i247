import { readFileSync, writeFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { installWorkflows } from '../../src/runtime/install-workflows.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';

it('installs the shipped T3 scenario and refuses to overwrite a different version', () => {
  const directory = temporaryDirectory('install-workflow-');
  try {
    const path = installWorkflows(process.cwd(), directory.path);
    expect(readFileSync(path)).toEqual(readFileSync('workflows/management.ts'));
    expect(installWorkflows(process.cwd(), directory.path)).toBe(path);
    writeFileSync(path, 'existing version');
    expect(() => installWorkflows(process.cwd(), directory.path)).toThrow('Publish changes as a new workflow version');
    expect(readFileSync(path, 'utf8')).toBe('existing version');
  } finally { directory.remove(); }
});
