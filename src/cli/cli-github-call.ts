import { assertProject } from '../config/project-identity.js';
import * as fs from 'node:fs';
import { loadConfig } from '../config/config-file.js';
import { renderDecision, renderUpdate } from './render-cli.js';
import { callTool, createGithubTools } from '../tools/tools.js';
import { VerbRefusal } from '../model/verb-refusal.js';

const toolCallPositionals = 2;
const toolInputByteLimit = 65_536;

import type { CliContext } from './cli-input.js';

export function callGithubTool(context: CliContext) {
  const { values, positionals, name, output } = context;
  if (!values.config || !values.role || !values.session || !values.project) throw new VerbRefusal('GitHub process requires configured immutable startup role/session and project');
  const config = loadConfig(values.config);
  assertProject(config, values.project!);
  if (positionals.length !== toolCallPositionals || !(values['input-file'] || values.text)) throw new VerbRefusal('github-call requires tool and input-file');
  const input = readToolInput(values['input-file'] ?? '<inline>', values.text);
  if (!input || typeof input !== 'object' || !('projectId' in input) || input.projectId !== values.project) throw new VerbRefusal('Input projectId must match selected project');
  const tools = createGithubTools(config, { role: values.role, sessionId: values.session });
  const result = callTool(tools, name!, input);
  output(result, () => name === 'github.decision' ? renderDecision(result) : renderUpdate(result), 0);
  return;

}

function readToolInput(file: string, inline?: string) {
  const source = inline ?? fs.readFileSync(file, 'utf8');
  if (Buffer.byteLength(source) > toolInputByteLimit) throw new VerbRefusal(`GitHub tool input exceeds ${toolInputByteLimit} bytes`);
  let input: unknown;
  try { input = JSON.parse(source); }
  catch (error) {
    if (error instanceof SyntaxError) throw new VerbRefusal(`Invalid JSON input in ${file}; correct the file to contain valid JSON`);
    throw error;
  }
  return input;
}
