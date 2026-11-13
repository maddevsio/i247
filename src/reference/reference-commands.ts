import { commandCatalog, decisionNotesGuidance } from '../cli/command-catalog.js';
import { commandSchemas, schemaDocument, schemaFlags } from '../cli/command-schema.js';
import { jsonBlock, referencePage } from './reference-format.js';

export function commandReference(root: string): string {
  const rows = commandCatalog.map(entry => `| ${entry.name} | \`${schemaFlags(entry.name).replaceAll('|', '\\|')}\` | ${entry.description} |`);
  const schemas = Object.keys(commandSchemas).map(name => `## ${name} schema\n\n${jsonBlock(schemaDocument(name))}`);
  return referencePage(root, 'Command catalog and available operation schemas',
    ['src/commands/commands.json', 'src/cli/command-catalog.ts', 'src/cli/command-schema.ts', 'src/cli/command-output-schema.ts', 'src/cli/markdown-input.ts'],
    ['The catalog describes the shipped i247 interface. Flags and JSON/Markdown requests (--input file or --input - for stdin) use the same per-verb schema. A leading --- line detects Markdown; --input-format json|markdown selects explicitly. Identity remains in --role/--session startup flags. Use --schema without configuration.', '',
      '| Command | Inputs | Purpose |', '| --- | --- | --- |', ...rows, '',
      '## Decision notes', '', decisionNotesGuidance, '', ...schemas].join('\n'));
}
