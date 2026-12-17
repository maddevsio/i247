import { configWithGithubVariables, readConfigDocument } from '../fixtures/configuration/config-document.js';
import { z } from 'zod';
import '../fixtures/onboarding/startup-mocks.js';
import { expect, it, vi } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { stringify } from 'yaml';
import { runCli } from '../../src/cli/cli.js';
import { loadConfig } from '../../src/config/file.js';
import * as configFile from '../../src/config/file.js';
import { probe } from '../../src/onboarding/process.js';
import { startupProbe, startupFixture } from '../fixtures/onboarding/startup.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';

const startupReport = z.object({ checked: z.array(z.string()).or(z.string()), next: z.string(), step: z.string().optional() });

it('distinguishes effective overlay failure from valid tracked config through both CLI commands', async () => {
  const fixture = startupFixture(), external = temporaryDirectory('overlay-');
  const overlay = join(external.path, 'broken.yaml');
  const config = readConfigDocument(fixture.path);
  config.operational = { driver: 'file', path: relative(fixture.root, overlay) };
  writeFileSync(fixture.path, stringify(config)); writeFileSync(overlay, '[]');
  vi.mocked(probe).mockImplementation(startupProbe('main'));
  try {
    let check = '';
    await runCli(['config', 'check', '--config', fixture.path], text => { check += text; });
    expect(check).toContain('Config valid');
    let human = '';
    await runCli(['hello', '--config', fixture.path], text => { human += text; });
    expect(human).toContain('checked: Effective configuration');
    for (const command of ['hello', 'setup', 'diagnostics']) {
      let output = '';
      await runCli([command, '--config', fixture.path, '--format', 'json'], text => { output += text; });
      const result = startupReport.parse(JSON.parse(output));
      expect(result.checked).toContain('Effective configuration');
      expect(result.checked).toContain(overlay);
      expect(result.checked).toContain('repair the YAML mapping');
      expect(result.next).toBe(`i247 ${command === 'diagnostics' ? 'diagnostics' : 'setup'} --config '${fixture.path}'`);
    }
    writeFileSync(overlay, '{}');
    let repaired = '';
    await runCli(['diagnostics', '--config', fixture.path, '--format', 'json'], text => { repaired += text; });
    expect(startupReport.parse(JSON.parse(repaired)).step).not.toBe('config-check');
  } finally { fixture.remove(); external.remove(); vi.resetAllMocks(); }
});

it('directs an unavailable non-file store to its configuration and permissions', async () => {
  const fixture = startupFixture();
  const config = configWithGithubVariables(fixture.path);
  writeFileSync(fixture.path, stringify(config));
  const load = vi.spyOn(configFile, 'loadConfig').mockImplementation(() => { throw new Error('store unavailable'); });
  try {
    let output = '';
    await runCli(['hello', '--config', fixture.path, '--format', 'json'], text => { output += text; });
    expect(JSON.parse(output)).toHaveProperty('next', `i247 setup --config '${fixture.path}'`);
    expect(load).toHaveBeenCalledWith(fixture.path);
    vi.mocked(probe).mockImplementation(startupProbe('main'));
    let diagnostics = '';
    await runCli(['diagnostics', '--config', fixture.path, '--format', 'json'], text => { diagnostics += text; });
    expect(startupReport.parse(JSON.parse(diagnostics)).checked).toContain('Inspect the effective configuration and any operational store permissions');
    delete config.operational; writeFileSync(fixture.path, stringify(config));
    output = '';
    await runCli(['hello', '--config', fixture.path, '--format', 'json'], text => { output += text; });
    expect(startupReport.parse(JSON.parse(output)).checked).toContain('Inspect the effective configuration and any operational store permissions');
  } finally { load.mockRestore(); fixture.remove(); vi.resetAllMocks(); }
});

it('keeps copied bootstrap configurations independent of a sibling overlay', () => {
  const parent = temporaryDirectory('bootstrap-siblings-');
  const template = readConfigDocument('i247.bootstrap.yaml');
  const roots = ['alpha', 'beta'].map(id => ({ id, root: join(parent.path, id) }));
  try {
    mkdirSync(join(parent.path, '.state'));
    writeFileSync(join(parent.path, '.state/example.local.yaml'), '[]');
    for (const { id, root } of roots) {
      mkdirSync(root);
      writeFileSync(join(root, 'README.md'), '# Target');
      const path = join(root, 'i247.yaml');
      writeFileSync(path, stringify({ ...template, id }));
      const loaded = loadConfig(path);
      expect(loaded.id).toBe(id);
      expect(loaded).not.toHaveProperty('operational');
    }
  } finally { parent.remove(); }
});
