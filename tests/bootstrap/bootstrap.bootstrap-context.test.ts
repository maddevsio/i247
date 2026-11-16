import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { startupContext } from '../../src/bootstrap/bootstrap.js';
import { runCli } from '../../src/cli/cli.js';
import * as configOwner from '../../src/config/config.js';
import * as briefingOutput from '../../src/bootstrap/render-briefing.js';
import { configuration } from '../fixtures/fixture.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';

it('renders briefing with large context pointers without inheriting the JSON bootstrap budget', async () => {
  const temp = temporaryDirectory('long-briefing-');
  try {
    const config = configuration();
    config.projects.example.root = temp.path;
    const segment = 'context-pointer'.repeat(8);
    config.projects.example.context = { product: Array(4).fill(segment).join('/') + '/entry.md' };
    mkdirSync(join(temp.path, Array(4).fill(segment).join('/')), { recursive: true });
    writeFileSync(join(temp.path, config.projects.example.context.product), 'Context');
    const path = join(temp.path, 'config.yaml');
    writeFileSync(path, (await import('yaml')).stringify(config));
    const output: string[] = [];
    runCli(['--config', path, '--role', 'implementer', '--project', 'example', 'briefing'], value => output.push(value));
    expect(output[0]).toContain('sections: context: project');
    expect(Buffer.byteLength(output[0])).toBeLessThanOrEqual(4096);
    expect(output[0]).toContain('tools: runtime, commands');
    expect(output[0].split('\n').some(line => line.startsWith('next:'))).toBe(true);
    runCli(['--config', path, '--role', 'implementer', '--project', 'example', '--format', 'json', 'briefing'], value => output.push(value));
    expect(JSON.parse(output[1]).project.context.product).toBe(config.projects.example.context.product);
  } finally { temp.remove(); }
});

it('keeps coordinator guidance available when the project has no GitHub contract', () => {
  const temp = temporaryDirectory('offline-briefing-');
  try {
    const config = configuration();
    delete config.projects.example.githubReadiness;
    const path = join(temp.path, 'config.json');
    writeFileSync(path, JSON.stringify(config));
    const output: string[] = [];
    runCli(['briefing', '--config', path, '--project', 'example', '--role', 'coordinator', '--format', 'json'], value => output.push(value));
    expect(JSON.parse(output[0]).board).toBeUndefined();
  } finally { temp.remove(); }
});

it('validates optional reserved context paths and briefs entry, directory, then named files', () => {
  const temp = temporaryDirectory('project-context-');
  try {
    mkdirSync(join(temp.path, 'docs'));
    writeFileSync(join(temp.path, 'docs/start.md'), 'Contents are not inlined');
    const config = configuration();
    config.projects.example.root = '.';
    const combinations: Record<string, string>[] = [
      {}, { entry: 'docs/start.md' }, { directory: 'docs' },
      { product: 'docs/start.md' },
      { product: 'docs/start.md', directory: 'docs', entry: 'docs/start.md' },
    ];
    for (const context of combinations) {
      config.projects.example.context = context;
      const parsed = configOwner.parseConfig(config, temp.path);
      expect(parsed.projects.example.root).toBe(temp.path);
      const source = startupContext(parsed, 'implementer', 'example');
      const expected = ['entry', 'directory', 'product'].filter(key => key in context);
      expect(Object.keys(JSON.parse(source).project.context)).toEqual(expected);
      const text = briefingOutput.renderBriefingDetails(source);
      expect(text.split('\n').filter(line => line.startsWith('context.')).map(line => line.split(':')[0])).toEqual(expected.map(key => `context.${key}`));
      if ('entry' in context) expect(text).toContain('context.entry: docs/start.md (read first)');
      if ('directory' in context) expect(text).toContain('context.directory: docs (further context on demand)');
      expect(text).not.toContain('Contents are not inlined');
    }
    for (const [key, path, kind] of [
      ['entry', 'absent', 'file'], ['directory', 'absent', 'directory'], ['product', 'absent', 'file'],
      ['entry', 'docs', 'file'], ['directory', 'docs/start.md', 'directory'], ['product', 'docs', 'file'],
      ['entry', 'missing\nfile', 'file'], ['entry', 'x'.repeat(300), 'file'],
    ]) {
      config.projects.example.context = { [key]: path };
      expect(() => configOwner.parseConfig(config, temp.path)).toThrow(`Invalid context.${key}: expected existing ${kind}`);
    }
    config.projects.example.root = temp.path;
    const path = join(temp.path, 'config.json');
    writeFileSync(path, JSON.stringify(config));
    try {
      execFileSync('node', ['dist/main.js', '--config', path, '--project', 'example', '--role', 'implementer', 'briefing'], { stdio: 'pipe' });
      throw new Error('Expected refusal');
    } catch (error) {
      const failure = error as { status: number; stderr: Buffer; stdout: Buffer };
      expect(failure.status).toBe(2);
      expect(failure.stdout.toString()).toBe('');
      expect(failure.stderr.toString().split('\n').filter(line => line.startsWith('refused:'))).toHaveLength(1);
      expect(failure.stderr.toString()).not.toContain(' at parseConfig');
    }
  } finally { temp.remove(); }
});
