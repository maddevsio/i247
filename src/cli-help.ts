import { commandCatalog } from './command-catalog.js';
import { VerbRefusal } from './verb-refusal.js';

/** Parameter names live with the verb catalog; execution retains owning validators. */
export function cliHelp(command: string | undefined): string {
  if (!command || command === 'help') return ['i247 <verb> --flag value', ...commandCatalog.map(entry => `  i247 ${entry.name} ${entry.inputs}  ${entry.description}`), 'Use --quiet to suppress progress on stderr.', 'Use i247 <verb> --help for parameters. Repository checks: make setup | check'].join('\n') + '\n';
  const entry = commandCatalog.find(entry => entry.name === command);
  if (!entry) throw new VerbRefusal('Unknown command; use i247 --help');
  return `i247 ${entry.name} ${entry.inputs}\n${entry.description}\n  --config path  Select factory configuration\n  --format text|json  Select output format (html for capacity, board, owner-report, github-inventory)\n  --quiet  Suppress progress on stderr\n  --help  Show this help\n`;
}
