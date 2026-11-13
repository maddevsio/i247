import { outputFormats } from './cli-formats.js';
import { schemaFlags } from './command-schema.js';
import { commandCatalog } from './command-catalog.js';
import { VerbRefusal } from './verb-refusal.js';

/** Parameter names live with the verb catalog; execution retains owning validators. */
export function cliHelp(command: string | undefined): string {
  if (!command || command === 'help') return ['i247 <verb> --flag value', ...commandCatalog.map(entry => `  i247 ${entry.name} ${schemaFlags(entry.name)}  ${entry.description}`), 'Use i247 <verb> --help for parameters. Repository checks: make setup | check'].join('\n') + '\n';
  const entry = commandCatalog.find(entry => entry.name === command);
  if (!entry) throw new VerbRefusal('Unknown command; use i247 --help');
  return `i247 ${entry.name} ${schemaFlags(entry.name)}\n${entry.description}\n  --format ${outputFormats(entry.name).join('|')}  Select output format\n  --input file.json|-  Whole request from JSON (use - for stdin); role/session stay startup flags\n  --schema  Print input and output JSON Schema\n  --quiet  Suppress progress on stderr\n  --help  Show this help\n`;
}
