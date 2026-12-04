import * as ciEvidence from '../ci/ci-evidence.js';
import { markdownEncoding } from './markdown-input.js';
import { outputFormats } from './cli-formats.js';
import { schemaFlags } from './command-schema.js';
import { commandCatalog } from './command-catalog.js';
import * as stageHelp from './stage-help.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { acEvidenceExample, acEvidenceOption } from './ac-evidence-option.js';

/** Parameter names live with the verb catalog; execution retains owning validators. */
export function helpCatalog(values: Record<string, string | boolean | undefined>) {
  if (!values.role || values.all) return commandCatalog;
  return stageHelp.focusedCommands(values).map(entry => ({ ...commandCatalog.find(row => `i247 ${row.name}` === entry.command)!, description: entry.description }));
}

export function cliHelp(command: string | undefined, values: Record<string, string | boolean | undefined> = {}): string {
  if (!command || command === 'help') return ['i247 <verb> --flag value', ...helpCatalog(values).map(entry => `  i247 ${entry.name} ${schemaFlags(entry.name)}  ${entry.description}`), 'Use --role ROLE for focused tools; --all for the full list. Start with briefing, then task-status for the current stage and next action. Use i247 <verb> --help for parameters. Repository checks: make setup | check'].join('\n') + '\n';
  const entry = commandCatalog.find(entry => entry.name === command);
  if (!entry) throw new VerbRefusal('Unknown command; use i247 --help');
  const markdown = markdownEncoding(command);
  const acEvidenceHelp = command === 'task-impl' ? `  --ac-evidence JSON  ${acEvidenceOption.description}\n  Example: --ac-evidence '${acEvidenceExample}'\n` : '';
  return `i247 ${entry.name} ${schemaFlags(entry.name)}\n${entry.description}\n${command === 'ci-status' ? `  --mode ${ciEvidence.ciModeSchema.options.join('|')}  CI identity (default follows delivery policy)\n` : ''}${acEvidenceHelp}  --format ${outputFormats(entry.name).join('|')}  Select output format\n  --input file.json${markdown ? '|file.md' : ''}|-  Whole request from JSON${markdown ? ' or Markdown' : ''} (use - for stdin); role/session stay startup flags\n  --input-format json|markdown  Override input detection\n${markdown ? `  Markdown body field: ${markdown.bodyField}\nExample (role/session stay startup flags):\n${markdown.example}` : ''}  --schema  Print input and output JSON Schema\n  --quiet  Suppress progress on stderr\n  --help  Show this help\n`;
}
