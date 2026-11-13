import * as adrOwner from './adr-project.js';
import * as githubContext from './github-cli-context.js';
import * as taskStatus from './task-status.js';
import * as boardOwner from './board.js';
import { throttleBoard } from './throttle-board.js';
import { startupContext } from './bootstrap.js';
import * as commands from './command-catalog.js';
import { loadConfig } from './config-file.js';
import * as handoverOwner from './handover.js';
import { renderBoard } from './output/board.js';
import * as cliOutput from './output/cli.js';
import { VerbRefusal } from './verb-refusal.js';

import { requireCliOptions, type CliContext } from './cli-input.js';

export function showCommandHelp(context: CliContext) {
  const { values, positionals, name, output } = context;
  if (!values.config || !values.project || positionals.length !== 2) throw new VerbRefusal('command-help requires config, project and command');
  const config = loadConfig(values.config);
  if (!Object.hasOwn(config.projects, values.project)) throw new VerbRefusal('Unknown project');
  const result = commands.commandHelp(config, values.role ?? config.topology.coordinator, name!, values.project, values.config);
  output(result, () => cliOutput.renderHelp(result));
  return;

}

export function showBoard(context: CliContext) {
  const values = requireCliOptions(context, ['config', 'project'], ['config', 'project', 'format'], 'board requires config and project; no extra arguments');
  const { output } = context;
  const config = loadConfig(values.config);
  const board = throttleBoard(config, values.project, boardOwner.projectBoard(config, values.project));
  output(board, () => renderBoard(board));
  return;

}

export function showHandover(context: CliContext) {
  const values = requireCliOptions(context, ['config', 'project', 'role', 'session'], ['config', 'project', 'role', 'session', 'format'], 'handoverOwner.handover requires config, project, coordinator role and session only');
  const { output } = context;
  const result = handoverOwner.handover(loadConfig(values.config), values.project, values.role, values.session);
  output(result, () => handoverOwner.renderHandover(result));
  return;

}

export function showBriefing(invocation: CliContext) {
  const { values, positionals, write } = invocation;
  if (!values.config || !values.role || !values.project) throw new VerbRefusal('briefing requires --config PATH --role ROLE --project PROJECT');
  if (positionals.length !== 1 || values.db !== undefined || values.session !== undefined) throw new VerbRefusal('briefing accepts only --config, --role and --project; task context is optional separate input');
  const config = loadConfig(values.config);
  const context = JSON.parse(startupContext(config, values.role, values.project, values.config));
  if (values.role === config.topology.coordinator && config.projects[values.project].githubReadiness) context.board = throttleBoard(config, values.project, boardOwner.projectBoard(config, values.project));
  if (values.issue) {
    if (!/^[1-9][0-9]*$/.test(values.issue)) throw new VerbRefusal('Issue must be a positive integer');
    const { settings } = githubContext.githubCommandContext(values as Record<string, string | undefined>, false);
    context.adrs = adrOwner.matchedAdrs(config.projects[values.project], taskStatus.projectTaskStatus(settings, Number(values.issue)).labels);
  }
  const source = JSON.stringify(context, null, 2) + '\n';
  write(values.format === 'json' ? source : cliOutput.renderBriefing(source));
  return;

}
