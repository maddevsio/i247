import type { startupContext } from '../bootstrap.js';
import { text } from './text.js';
export function renderBriefing(source: ReturnType<typeof startupContext>): string {
  const status = JSON.parse(source);
  return text(`briefing · ${status.role} · ${status.project.id}`, {
    thread_titles: status.threadTitles, root: status.project.root, context: status.project.context, authority: status.authority,
    commands: status.commands.map((c: { command: string; inputs: string }) => `${c.command} ${c.inputs}`),
  }, status.next);
}
