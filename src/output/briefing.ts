import type { startupContext } from '../bootstrap.js';
import { text } from './text.js';
export function renderBriefing(source: ReturnType<typeof startupContext>): string {
  const status = JSON.parse(source);
  if (status.decisionGuidance) return [`briefing · ${status.role} · ${status.project.id} · language: ${status.project.language}. ${status.artifactGuidance}`, ...status.decisionGuidance.map((line: string, index: number) => index === 0 ? `${line} ${status.communication}` : line), ...status.commands.map((c: { command: string; inputs: string }) => `${c.command} ${c.inputs}`)].join('\n') + `; ${status.cleanup}\n`;
  return text(`briefing · ${status.role} · ${status.project.id}`, {
    thread_titles: status.threadTitles, root: status.project.root, language: status.project.language, artifacts: status.artifactGuidance, taskTemplate: status.taskTemplate, taskCreation: status.taskCreation, context: status.project.context, authority: status.authority,
    communication: status.communication, validation: status.validation, decisionSequence: status.decisionSequence,
    commands: status.commands.map((c: { command: string; inputs: string }) => `${c.command} ${c.inputs}`),
  }, status.next + (status.cleanup ? '; ' + status.cleanup : ''));
}
