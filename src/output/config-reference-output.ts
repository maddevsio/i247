import { configReference } from '../config/config-reference.js';

const headers = ['Key', 'Type', 'Default', 'Operational', 'Description'];
const example = 'https://github.com/maddevsio/i247/blob/main/examples/factory.yaml';

export function renderConfigReference(format: string | undefined): string {
  const rows = configReference().map(row => [row.key, row.type, row.default, row.operational, row.description]);
  if (format === 'md' || format === 'markdown') {
    const line = (cells: string[]) => '| ' + cells.map(cell => cell.replaceAll('|', '\\|').replaceAll('\n', ' ')).join(' | ') + ' |';
    return `[Example: examples/factory.yaml](${example})\n\n${[line(headers), line(headers.map(() => '---')), ...rows.map(line)].join('\n')}\n`;
  }
  return `Example: examples/factory.yaml\n${headers.join('\t')}\n${rows.map(row => row.join('\t')).join('\n')}\n`;
}
