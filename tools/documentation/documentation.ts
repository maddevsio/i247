import { markdownLinks } from './markdown-links.js';
import { docLinkError } from './links.js';
import { refreshDefaults } from './defaults.js';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { configExampleErrors, readExample } from './config-examples.js';
import { documentedCommandErrors } from './commands.js';
import { readTrackedConfig } from '../../src/config/tracked-config.js';

/** Run offline drift checks over the maintained guides and shipped config examples. */
export function checkDocs(root: string, refresh: boolean): string[] {
  const files = ['README.md', 'AGENTS.md', ...readdirSync(join(root, 'docs')).filter(name => name.endsWith('.md')).map(name => `docs/${name}`)];
  const baseline = readExample(join(root, 'i247.bootstrap.yaml'));
  const targets = [...readFileSync(join(root, 'Makefile'), 'utf8').matchAll(/^([\w -]+):/gm)].flatMap(match => match[1].split(' '));
  const errors = files.flatMap(file => documentErrors(root, file, baseline, targets, refresh));
  const examples = ['examples', 'examples/config'].flatMap(directory =>
    (existsSync(join(root, directory)) ? readdirSync(join(root, directory)) : [])
      .filter(name => /\.ya?ml$/.test(name)).map(name => `${directory}/${name}`));
  for (const file of ['i247.bootstrap.yaml', ...examples]) {
    try { readTrackedConfig(join(root, file)); }
    catch (error) { errors.push(`${file}:1: ${String(error)}`); }
  }
  return errors;
}

function documentErrors(root: string, file: string, baseline: unknown, targets: string[], refresh: boolean): string[] {
  const path = join(root, file);
  const original = readFileSync(path, 'utf8');
  const errors: string[] = [];
  const report = (offset: number, message: string) => errors.push(`${file}:${original.slice(0, offset).split('\n').length}: ${message}`);
  const source = refreshDefaults(original, refresh, report);
  if (refresh && source !== original) writeFileSync(path, source);
  for (const match of source.matchAll(/```(?:yaml|yml)(?: config=([^\n]+))?\n([\s\S]*?)```/g)) {
    let yaml = match[2];
    if (match[1]) yaml = match[1].split('.').reverse().reduce((body, key) => `${key}:\n${body.split('\n').map(line => `  ${line}`).join('\n')}`, yaml);
    for (const error of configExampleErrors(yaml, baseline, root)) report(match.index, `Invalid config example: ${error}`);
  }
  checkCommands(source, targets, report);
  for (const link of markdownLinks(source)) {
    const messages = 'error' in link ? [link.error] : docLinkError(path, link.target);
    for (const message of messages) report(link.offset, message);
  }
  return errors;
}

function checkCommands(source: string, targets: string[], report: (offset: number, message: string) => void) {
  for (const match of source.matchAll(/```(?:sh|bash|shell|console)\n([\s\S]*?)```|`([^`\n]+)`/g)) {
    const complete = match[1] !== undefined;
    const text = match[1] ?? match[2];
    let offset = match.index + (complete ? match[0].indexOf('\n') + 1 : 1);
    let start = offset;
    let logical = '';
    for (const line of text.split('\n')) {
      if (!logical) start = offset;
      offset += line.length + 1;
      logical += line;
      if (logical.endsWith('\\')) { logical = logical.slice(0, -1) + ' '; continue; }
      for (const error of documentedCommandErrors(logical, targets, complete || (/--config\s/.test(logical) && !/\.\.\.|\[|\|/.test(logical)))) report(start, error);
      logical = '';
    }
  }
}
