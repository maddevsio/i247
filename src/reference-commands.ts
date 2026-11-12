import { z } from 'zod';
import { commandCatalog, decisionNotesGuidance } from './command-catalog.js';
import { githubUpdateInput, githubDecisionInput } from './github-update.js';
import { jsonBlock, referencePage } from './reference-format.js';

export function commandReference(root: string): string {
  const rows = commandCatalog.map(entry => `| ${entry.name} | \`${entry.inputs.replaceAll('|', '\\|')}\` | ${entry.description} |`);
  const schemas = Object.entries({ 'task-update': githubUpdateInput, 'task-decision': githubDecisionInput })
    .map(([name, schema]) => `## ${name} input\n\n${jsonBlock(z.toJSONSchema(schema))}`);
  return referencePage(root, 'Command catalog and available operation schemas',
    ['src/commands.json', 'src/command-catalog.ts', 'src/github-update-input.ts'],
    ['The catalog describes the shipped Make interface. Full per-verb schemas await #287.', '',
      '| Command | Inputs | Purpose |', '| --- | --- | --- |', ...rows, '',
      '## Decision notes', '', decisionNotesGuidance, '', ...schemas].join('\n'));
}
