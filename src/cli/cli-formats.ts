import { VerbRefusal } from '../model/verb-refusal.js';

const htmlCommands = ['capacity', 'board', 'owner-report', 'github-inventory', 'config'];

export function outputFormats(command: string): string[] {
  const formats = ['text', 'json', 'brief', 'markdown', ...command === 'config' ? ['md'] : []];
  return htmlCommands.includes(command) ? [...formats, 'html'] : formats;
}

export function validateCliFormat(command: string | undefined, format: string | undefined) {
  if (format === 'html' && !htmlCommands.includes(command ?? '')) throw new VerbRefusal('HTML output supports capacity, board, owner-report, github-inventory and config reference only');
  if (format !== undefined && !outputFormats(command ?? '').includes(format)) throw new VerbRefusal('Output format must be text or json (brief/markdown alias text); selected views also support html');
}
