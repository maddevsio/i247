import type { CliContext } from '../cli/cli-input.js';
import { preflightExpectations } from './expectations.js';
import { VerbRefusal } from '../cli/verb-refusal.js';
import { githubCommandContext } from '../github/github-cli-context.js';
import { checkPreflight, renderPreflightCheck } from './check.js';
import { readFileSync } from 'node:fs';
import { showBriefing } from '../cli/cli-read.js';
import { loadConfig } from '../config/config-file.js';
import { projectTaskStatus } from '../task/task-status.js';

const instruction = 'Do not act. Reply only with a checklist: 1) files you will read, 2) commands you will run, in order and when, 3) what you will publish and when you stop, 4) whom you will ask and when.';

export async function runPreflight(context: CliContext) {
  const { values, positionals, output } = context;
  if (!values.config || !values.role || !values.project) throw new VerbRefusal('preflight requires config, role and project');
  const config = loadConfig(values.config);
  const expected = preflightExpectations(config, values.role, values.project, values.config);
  if (positionals[1] === 'check') {
    if (!values['input-file']) throw new VerbRefusal('preflight check requires --input checklist.md');
    const report = checkPreflight(readChecklist(values['input-file']), expected);
    output(report, () => renderPreflightCheck(report));
    return;
  }
  if (positionals.length !== 1 || values['input-file']) throw new VerbRefusal('Use preflight or preflight check --input checklist.md');
  const task = values.issue ? projectTaskStatus(githubCommandContext(values as Record<string, string | undefined>, false).settings, Number(values.issue)) : null;
  // Reuse the complete live briefing, including task bindings, matched decisions and sensor context.
  await showBriefing({ ...context, values: { ...values, format: 'json' }, write: source => {
    output({ instruction, briefing: JSON.parse(source), task, expected }, () => `${instruction}\n\n${source}\nTask stage and prerequisites:\n${JSON.stringify(task, null, 2)}\nStage help and expected steps (conditional on assignment and task-status):\n${JSON.stringify(expected, null, 2)}\n\n${instruction}\n`);
  } });
}

function readChecklist(path: string): string {
  try { return readFileSync(path, 'utf8'); }
  catch { throw new VerbRefusal('preflight check requires a readable checklist file'); }
}
