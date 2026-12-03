import { assertProject } from '../config/project-identity.js';
import { readFileSync } from 'node:fs';
import { loadConfig } from '../config/config-file.js';
import * as catalog from './adr-catalog.js';
import { projectAdrRoot } from './adr-project.js';
import { archiveAdr, newAdr, supersedeAdr } from './adr-write.js';
import { facts } from '../output/text.js';
import type { CliContext } from '../cli/cli-input.js';
import type { Adr } from './adr-schema.js';

export function runAdrCli(context: CliContext) {
  const { values, positionals, output } = context;
  const [, command, ...ids] = positionals;
  if (!values.config) throw new Error('adr requires configured project and arguments');
  const config = loadConfig(values.config);
  assertProject(config, values.project!);
  const root = projectAdrRoot(config);
  const result = execute(root, command, ids, values, config.root);
  output(result, () => {
    if (Array.isArray(result)) return listText(result);
    return typeof result === 'string' ? result : facts({ result }).join('\n') + '\n';
  });
}

function listText(records: Pick<Adr, 'id' | 'status' | 'title' | 'tags'>[]) {
  const rows = records.map(({ id, status, title, tags }) =>
    [id, status, title, `[${tags.join(', ')}]`].map(cell => cell.replaceAll(/[\r\n]+/g, ' ')));
  const alignedColumnCount = 3;
  const widths = rows[0]?.slice(0, alignedColumnCount).map((_, column) => Math.max(0, ...rows.map(row => row[column].length))) ?? [];
  return rows.map(row => row.map((cell, column) => cell.padEnd(widths[column])).join('  ') + '\n').join('');
}

function execute(root: string, command: string, ids: string[], values: CliContext['values'], projectRoot: string) {
  if (command === 'check') return { valid: catalog.validateAdrCatalog(root, projectRoot) };
  if (command === 'archive') return archiveAdr(root, ids[0]);
  if (command === 'supersede') return supersedeAdr(root, ids[0], ids[1]);
  if (command === 'new') {
    return newAdr(root, values.title!, values.tags!.split(',').map(tag => tag.trim()));
  }
  const records = catalog.readAdrCatalog(root);
  if (command === 'show') {
    const record = records.find(record => record.id === ids[0]);
    if (!record) throw new Error('Unknown decision id');
    return readFileSync(record.file, 'utf8');
  }
  return records.filter(record => (!values.tag || record.tags.includes(values.tag)) && (!values.status || record.status === values.status))
    .sort((a, b) => a.id.localeCompare(b.id)).map(({ id, title, status, tags }) => ({ id, title, status, tags }));
}
