import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { FactoryConfig } from '../config/config.js';
import { readAdrCatalog } from './adr-catalog.js';

export function projectAdrRoot(project: FactoryConfig['projects'][string]) {
  return resolve(project.root, project.decisions);
}

/** Area labels share the catalog vocabulary; content is opened only on demand. */
export function matchedAdrs(project: FactoryConfig['projects'][string], labels: string[]) {
  const root = projectAdrRoot(project);
  if (!labels.length || !existsSync(root)) return [];
  const areas = labels.map(label => label.replace(/^area:/, ''));
  return readAdrCatalog(root).filter(adr => adr.status === 'accepted' && adr.tags.some(tag => areas.includes(tag)))
    .sort((a, b) => a.id.localeCompare(b.id)).map(({ id, title }) => ({ id, title }));
}
