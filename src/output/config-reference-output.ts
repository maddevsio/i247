import { configReference } from '../config/config-reference.js';
import { htmlDocument, htmlTable, writeHtml } from './html.js';

const headers = ['Key', 'Type', 'Default', 'Operational', 'Description'];
const example = 'https://github.com/maddevsio/i247/blob/main/examples/factory.yaml';

/** HTML follows the shared CLI convention: stdout names the saved view. */
export function renderConfigReference(format: string | undefined): string {
  const rows = configReference().map(row => [row.key, row.type, row.default, row.operational, row.description]);
  if (format === 'html') return writeHtml(htmlDocument(`<p>Example: <a href="${example}">examples/factory.yaml</a></p>${htmlTable(headers, rows)}`));
  if (format === 'md' || format === 'markdown') {
    const line = (cells: string[]) => '| ' + cells.map(cell => cell.replaceAll('|', '\\|').replaceAll('\n', ' ')).join(' | ') + ' |';
    return `[Example: examples/factory.yaml](${example})\n\n${[line(headers), line(headers.map(() => '---')), ...rows.map(line)].join('\n')}\n`;
  }
  return `Example: examples/factory.yaml\n${headers.join('\t')}\n${rows.map(row => row.join('\t')).join('\n')}\n`;
}
