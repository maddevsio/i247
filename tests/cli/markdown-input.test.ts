import * as fs from 'node:fs';
import * as markdown from '../../src/cli/markdown-input.js';
import { requestValues } from '../../src/cli/cli-request.js';
import { cliHelp } from '../../src/cli/cli-help.js';
import { schemaDocument } from '../../src/cli/command-schema.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { invokeMainInput } from '../fixtures/main-fixture.js';

import { expect, it, vi } from 'vitest';

vi.mock('node:fs', { spy: true });
const body = '\n## Checked\r\n"quotes", \'single\', `backticks`\n```ts\nconst s = "\\n";\n```\n---\n  trailing spaces  \n';

it.each(['review', 'decide', 'task-result', 'task-new', 'task-edit', 'finding'])('decodes %s through the same schema with exact body preservation', command => {
  const encoding = markdown.markdownEncoding(command)!;
  const parsed = markdown.markdownRequest(command, encoding.example);
  parsed[encoding.bodyField] = body;
  const identity = { role: command === 'decide' ? 'acceptor' : 'implementer', session: 'trusted' };
  const temp = temporaryDirectory('markdown-request-');
  try {
    const file = `${temp.path}/request.md`;
    fs.writeFileSync(file, JSON.stringify(parsed));
    const json = requestValues(command, { input: file, ...identity }, [command]);
    const source = encoding.example.slice(0, encoding.example.indexOf('## Evidence')) + body;
    fs.writeFileSync(file, source);
    expect(requestValues(command, { input: file, ...identity }, [command])).toEqual(json);
    expect(requestValues(command, { input: file, 'input-format': 'markdown', ...identity }, [command])[encoding.bodyField]).toBe(body);
    const read = vi.spyOn(fs, 'readFileSync').mockReturnValueOnce(source.replaceAll('\n', '\r\n'));
    try {
      expect(requestValues(command, { input: '-', ...identity }, [command])[encoding.bodyField]).toBe(body.replaceAll('\n', '\r\n'));
      expect(read).toHaveBeenCalledWith(0, 'utf8');
    } finally { read.mockRestore(); }
    expect(schemaDocument(command).encodings.markdown).toEqual(encoding);
    expect(cliHelp(command)).toContain(`Markdown body field: ${encoding.bodyField}`);
    expect(cliHelp(command)).toContain(encoding.example);
  } finally { temp.remove(); }
});

it.each([
  '', '---\nproject: i247\n', 'prefix\n---\nproject: i247\n---\nbody',
  '---\n[invalid\n---\nbody', '---\n- item\n---\nbody', '---\nnull\n---\nbody',
  '---\nproject: a\nproject: b\n---\nbody', '---\nproject: !unsafe value\n---\nbody',
  '---\nproject: [nested]\n---\nbody', '---\n? [key]\n: value\n---\nbody',
  '---\n42: value\n---\nbody', '---\nproject: &a value\nconfig: *a\n---\nbody',
  '---\nsummary: duplicate\n---\nbody',
])('refuses malformed or ambiguous Markdown: %j', source => {
  expect(() => markdown.markdownRequest('task-result', source)).toThrow();
});

it.each([
  'project: !!str i247', 'project: !<tag:yaml.org,2002:str> i247',
  '!!str project: i247', '!<tag:yaml.org,2002:str> project: i247',
  '!!map\nproject: i247', 'project: ! i247',
])('refuses explicit YAML tags at the request boundary: %s', front => {
  const read = vi.spyOn(fs, 'readFileSync').mockReturnValue(`---\n${front}\n---\nbody`);
  try { expect(() => requestValues('task-result', { input: '-' }, ['task-result'])).toThrow('Explicit YAML tags'); }
  finally { read.mockRestore(); }
});

it('supports closing delimiter at EOF and rejects unsupported verbs', () => {
  expect(markdown.markdownRequest('task-result', '---\nproject: i247\n---')).toEqual({ project: 'i247', summary: '' });
  expect(() => markdown.markdownRequest('board', '---\nproject: i247\n---\nbody')).toThrow('not supported');
  expect(markdown.markdownEncoding('board')).toBeUndefined();
  expect(cliHelp('board')).not.toContain('Markdown body field');
});

it('enforces schema types, selectors, identity and format options at the shared request boundary', () => {
  const read = vi.spyOn(fs, 'readFileSync');
  try {
    for (const front of ['issue: 289', 'project: false', 'project: null', 'unknown: value', 'role: implementer', 'session: forged', 'text: wrong', 'project: !unsafe value']) {
      read.mockReturnValue(`---\n${front}\n---\nbody`);
      expect(() => requestValues('task-result', { input: '-' }, ['task-result'])).toThrow();
    }
    for (const flags of [{ 'input-format': 'yaml' }, { input: '-', 'input-format': 'yaml' }, { 'input-format': 'markdown' }]) {
      expect(() => requestValues('board', flags, ['board'])).toThrow('--input-format');
    }
    read.mockReturnValue('---\nproject: i247\n---\nbody');
    expect(() => requestValues('task-result', { input: '-', 'input-format': 'json' }, ['task-result'])).toThrow('Invalid JSON');
    read.mockReturnValue('{"format":"json"}');
    expect(requestValues('github-inventory', { input: '-', 'input-format': 'json' }, ['github-inventory'])).toEqual({ format: 'json' });
  } finally { read.mockRestore(); }
});

it('prints one refusal line for front matter type errors through the real CLI', async () => {
  const { spawnSync } = await import('node:child_process');
  for (const front of ['issue: 289', 'project: !unsafe value', 'project: !!str i247', 'project: !<tag:yaml.org,2002:str> i247', 'unknown: false', '? [complex]\n: key']) {
    const input = `---\n${front}\n---\n"body"\n`;
    const result = front === 'issue: 289'
      ? spawnSync(process.execPath, ['dist/main.js', 'task-result', '--quiet', '--input', '-'], { input, encoding: 'utf8' })
      : await invokeMainInput('task-result', input);
    expect(result).toMatchObject({ status: 2, stdout: '' });
    expect(result.stderr).toMatch(/^refused: [^\n]+\ngithub calls: [^\n]+\n$/);
  }
}, 30000);
