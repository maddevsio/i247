import type { Caller } from '../ade/caller.js';
import { prettyJson } from '../output/json.js';
import type { CliContext } from '../cli/input.js';
import { preflightExpectations } from './expectations.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import type { FactoryConfig } from '../config/config.js';
import { checkPreflight, renderPreflightCheck } from './check.js';
import { readFileSync } from 'node:fs';

const instruction = 'Do not act. Reply only with a checklist: 1) files you will read, 2) commands you will run, in order and when, 3) what you will publish and when you stop, 4) whom you will ask and when.';

export function validateBriefingPlan(values: CliContext['values']) {
  if (values['dry-run'] && values['check-plan']) throw new VerbRefusal('briefing --dry-run and --check-plan are mutually exclusive');
  if (values.section && (values['dry-run'] || values['check-plan'])) throw new VerbRefusal('briefing plan modes require the full context; omit --section');
}

export function checkBriefingPlan(context: CliContext, config: FactoryConfig, caller: Caller) {
  const { values, output } = context;
  const expected = preflightExpectations(config, values.role!, values.project!, values.config!, caller);
  const report = checkPreflight(readChecklist(values['check-plan']!), expected);
  output({ role: values.role, ...report }, () => renderPreflightCheck(report));
}

export function renderBriefingPlan(context: CliContext, config: FactoryConfig, source: string, task: unknown, rules: string[], caller: Caller) {
  const { values, output } = context;
  const expected = preflightExpectations(config, values.role!, values.project!, values.config!, caller);
  const briefing: unknown = JSON.parse(source);
  const result = { role: values.role, instruction, briefing, rules, task: task ?? null, expected };
  output(result, () => `${instruction}\n\n${source}\nRole rules:\n${rules.map(rule => `rule: ${rule}`).join('\n')}\nTask stage and prerequisites:\n${prettyJson(result.task)}\nStage help and expected steps (conditional on assignment and task-status):\n${prettyJson(expected)}\n\n${instruction}\n`);
}

function readChecklist(path: string): string {
  try { return readFileSync(path, 'utf8'); }
  catch { throw new VerbRefusal('briefing --check-plan requires a readable checklist file'); }
}
