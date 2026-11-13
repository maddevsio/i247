import { readFileSync } from 'node:fs';
import { loadConfig } from './config-file.js';
import * as catalog from './adr-catalog.js';
import { projectAdrRoot } from './adr-project.js';
import { newAdr, supersedeAdr } from './adr-write.js';
import { facts } from './output/text.js';
import type { CliContext } from './cli-input.js';

export function runAdrCli(context: CliContext) {
  const { values, positionals, output } = context;
  const [, command, ...ids] = positionals;
  const fields = command === 'list' ? ['tag', 'status'] : command === 'new' ? ['title', 'tags'] : [];
  const count = command === 'show' ? 1 : command === 'supersede' ? 2 : 0;
  if (!values.config || !values.project || !['list', 'show', 'new', 'supersede', 'check'].includes(command) || ids.length !== count ||
    ids.some(id => !/^\d{4}$/.test(id)) || Object.keys(values).some(key => !['config', 'project', 'format', ...fields].includes(key))) throw new Error('adr requires project and list/show/new/supersede/check arguments');
  const config = loadConfig(values.config);
  if (!Object.hasOwn(config.projects, values.project)) throw new Error('Unknown project');
  const root = projectAdrRoot(config.projects[values.project]);
  const result = execute(root, command, ids, values);
  output(result, () => typeof result === 'string' ? result : facts({ result }).join('\n') + '\n');
}

function execute(root: string, command: string, ids: string[], values: CliContext['values']) {
  if (command === 'check') return { valid: catalog.validateAdrCatalog(root) };
  if (command === 'supersede') return supersedeAdr(root, ids[0], ids[1]);
  if (command === 'new') {
    if (!values.title || !values.tags) throw new Error('adr new requires title and tags');
    return newAdr(root, values.title, values.tags.split(',').map(tag => tag.trim()));
  }
  const records = catalog.readAdrCatalog(root);
  if (command === 'show') {
    const record = records.find(record => record.id === ids[0]);
    if (!record) throw new Error('Unknown ADR id');
    return readFileSync(record.file, 'utf8');
  }
  if (values.status && !['accepted', 'superseded', 'deprecated'].includes(values.status)) throw new Error('Unknown ADR status');
  return records.filter(record => (!values.tag || record.tags.includes(values.tag)) && (!values.status || record.status === values.status))
    .sort((a, b) => a.id.localeCompare(b.id)).map(({ id, title, status, tags }) => ({ id, title, status, tags }));
}
