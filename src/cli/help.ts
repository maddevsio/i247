import { requiredAlternatives } from './command-constraints.js';
import * as ciEvidence from '../ci/evidence.js';
import { markdownEncoding } from './markdown-input.js';
import { outputFormats } from './formats.js';
import { schemaFlags } from './command-schema.js';
import { commandCatalog } from './command-catalog.js';
import * as stageHelp from './stage-help.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { acEvidenceExample, acEvidenceOption } from './ac-evidence-option.js';

const updateHelp = `  Installation modes require --runtime <path> and --config <path>.
  --check                     Read release metadata only. Exits 0 for up-to-date, update-available and unknown.
                              Defaults to the current installation; accepts --runtime <path> and --format json.
  --release <version-or-sha>  Install a published GitHub Releases package by stable SemVer version or full source commit SHA.
  --ref <source-sha>          Build from source at a full commit SHA. Use --repo <git-repository> to select the repository (default: current directory).
  --artifact <path>          Install a trusted local package. Requires --sha <source-sha> (full commit SHA) and --digest <sha256> (archive digest).
                             Use --package-version <version> to verify the local package version.
`;

export const onboardingHelp = {
  next: 'i247 hello [--config PATH]',
  setup: 'Prepare an installation and validate its configuration.',
  startup: 'Inspect configured roles and schedules and show how to start them.',
  assigned: 'i247 briefing --role ROLE',
};

const onboardingBlock = [
  `Asked to set up or start i247? Run ${onboardingHelp.next}.`,
  `  i247 setup    ${onboardingHelp.setup}`,
  `  i247 startup  ${onboardingHelp.startup}`,
  `Already assigned a role? Run ${onboardingHelp.assigned}.`,
];

/** Parameter names live with the verb catalog; execution retains owning validators. */
export function helpCatalog(values: Record<string, string | boolean | undefined>) {
  if (!values.role || values.all) return commandCatalog;
  return stageHelp.focusedCommands(values).map(entry => ({ ...commandCatalog.find(row => `i247 ${row.name}` === entry.command)!, description: entry.description }));
}

export function cliHelp(command: string | undefined, values: Record<string, string | boolean | undefined> = {}): string {
  if (!command || command === 'help') return ['i247 <verb> --flag value', ...(values.role && !values.all ? [] : onboardingBlock), ...helpCatalog(values).map(entry => `  i247 ${entry.name} ${schemaFlags(entry.name)}  ${entry.description}`), 'Use --role ROLE for focused tools; --all for the full list. Start with briefing, then task-status for the current stage and next action. Use i247 <verb> --help for parameters. Repository checks: make setup | check'].join('\n') + '\n';
  const entry = commandCatalog.find(entry => entry.name === command);
  if (!entry) throw new VerbRefusal('Unknown command; use i247 --help');
  const markdown = markdownEncoding(command);
  const alternatives = requiredAlternatives(command);
  const decisionHelp = command === 'review' || command === 'decide' ? `  Required: ${alternatives.map(name => `--${name}`).join(' or ')}\n` : '';
  const acEvidenceHelp = command === 'task-impl' ? `  --ac-evidence JSON  ${acEvidenceOption.description}\n  Example: --ac-evidence '${acEvidenceExample}'\n` : '';
  return `i247 ${entry.name} ${schemaFlags(entry.name)}\n${entry.description}\n${decisionHelp}${command === 'ci-status' ? `  --mode ${ciEvidence.ciModeSchema.options.join('|')}  CI identity (default follows delivery policy)\n` : ''}${acEvidenceHelp}${command === 'update' ? updateHelp : ''}  --format ${outputFormats(entry.name).join('|')}  Select output format\n  --input file.json${markdown ? '|file.md' : ''}|-  Whole request from JSON${markdown ? ' or Markdown' : ''} (use - for stdin); role/session stay startup flags\n  --input-format json|markdown  Override input detection\n${markdown ? `  Markdown body field: ${markdown.bodyField}\nExample (role/session stay startup flags):\n${markdown.example}` : ''}  --schema  Print input and output JSON Schema\n  --quiet  Suppress progress on stderr\n  --help  Show this help\n`;
}
