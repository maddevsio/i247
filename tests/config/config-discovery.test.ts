import { cliInput } from '../../src/cli/cli-input.js';
import { expect, it } from 'vitest';
import * as fs from 'node:fs';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { join } from 'node:path';
import { discoverConfig } from '../../src/config/config-discovery.js';

it('finds the nearest root from nested directories and preserves launcher fallback outside targets', () => {
  const temp = temporaryDirectory('i247-discovery-');
  const root = temp.path;
  try {
    const child = join(root, 'project');
    fs.mkdirSync(join(child, 'nested'), { recursive: true });
    fs.writeFileSync(join(root, 'i247.yaml'), 'version: 1');
    expect(discoverConfig(join(child, 'nested'))).toBe(join(root, 'i247.yaml'));
    fs.writeFileSync(join(child, 'i247.yaml'), 'version: 1');
    expect(discoverConfig(join(child, 'nested'), '/fallback')).toBe(join(child, 'i247.yaml'));
    expect(discoverConfig('/', '/fallback')).toBe('/fallback');
    expect(discoverConfig('/')).toBeUndefined();
    expect(discoverConfig()).toBe(join(process.cwd(), 'i247.yaml'));
    expect(cliInput(['config', 'show', '--default-config', '/installation/i247.yaml', '--config', '/override.yaml'], () => {}).values.config).toBe('/override.yaml');
    expect(cliInput(['config', 'show', '--default-config', '/installation/i247.yaml'], () => {}).values.config).toBe(join(process.cwd(), 'i247.yaml'));
  } finally { temp.remove(); }
});
