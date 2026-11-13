import * as fs from 'node:fs';
import { loadConfig } from '../config/config-file.js';
import { renderDecision, renderUpdate } from '../output/cli.js';
import { callTool, createGithubTools } from '../tools/tools.js';
import { VerbRefusal } from './verb-refusal.js';

import type { CliContext } from './cli-input.js';

export function callGithubTool(context: CliContext) {
  const { values, positionals, name, output } = context;
  if (!values.config || !values.role || !values.session || !values.project || values.db !== undefined) throw new VerbRefusal('GitHub process requires configured immutable startup role/session and project; no database');
  const config = loadConfig(values.config);
  if (!Object.hasOwn(config.projects, values.project)) throw new VerbRefusal('Unknown project');
  if (positionals.length !== 2 || !(values['input-file'] || values.text)) throw new VerbRefusal('github-call requires tool and input-file');
  const input = readToolInput(values['input-file'] ?? '<inline>', values.text);
  if (!input || typeof input !== 'object' || !('projectId' in input) || input.projectId !== values.project) throw new VerbRefusal('Input projectId must match selected project');
  const tools = createGithubTools(config, { role: values.role, sessionId: values.session });
  const result = callTool(tools, name!, input);
  output(result, () => name === 'github.decision' ? renderDecision(result) : renderUpdate(result), 0);
  return;

}

function readToolInput(file: string, inline?: string) {
  const source = inline ?? fs.readFileSync(file, 'utf8');
  if (Buffer.byteLength(source) > 65536) throw new VerbRefusal('GitHub tool input exceeds 65536 bytes');
  let input: unknown;
  try { input = JSON.parse(source); }
  catch (error) {
    if (error instanceof SyntaxError) throw new VerbRefusal(`Invalid JSON input in ${file}; correct the file to contain valid JSON`);
    throw error;
  }
  return input;
}
