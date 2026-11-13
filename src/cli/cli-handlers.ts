import { runConfigCli } from '../config/config-cli.js';
import { showOwnerReport } from '../bootstrap/owner-report.js';
import { runAdrCli } from '../adr/adr-cli.js';
import type { CliContext } from './cli-input.js';
import { showGithubInventory } from '../github/github-inventory.js';
import { dispatchCliCi, showCliCi } from './cli-ci.js';
import { deliverCliQueue } from './cli-delivery-queue.js';
import { showCliCapacity, verifyCliRevision, resetCliCapacity } from './cli-execution.js';
import { callGithubTool } from './cli-github-call.js';
import { showBoard, showBriefing, showCommandHelp, showHandover } from './cli-read.js';

export const cliHandlers: Record<string, (context: CliContext) => void | Promise<void>> = {
  adr: runAdrCli,
  config: runConfigCli,
  'owner-report': showOwnerReport,
  'command-help': showCommandHelp,
  'github-inventory': showGithubInventory,
  'github-call': callGithubTool,
  board: showBoard,
  'ci-dispatch': dispatchCliCi,
  'ci-status': showCliCi,
  capacity: showCliCapacity,
  'capacity-reset': resetCliCapacity,
  'deliver-queue': deliverCliQueue,
  handover: showHandover,
  briefing: showBriefing,
  verify: verifyCliRevision,
};

