import { z } from 'zod';

export const english = { sections: ['Problem / goal', 'In scope', 'Out of scope', 'Acceptance criteria'] };
export const taskSectionsSchema = z.array(z.string().trim().min(1).max(120).regex(/^[^\r\n#]+$/)).length(4)
  .refine(names => new Set(names).size === names.length, 'Task section headings must be unique')
  .describe('Ordered problem/goal, in-scope, out-of-scope and acceptance-criteria heading names, without ##. Defaults to English.');

export function taskHeadings(config: { taskSections?: string[] }) {
  return { sections: config.taskSections ?? english.sections };
}
