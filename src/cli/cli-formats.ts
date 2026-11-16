import { VerbRefusal } from '../model/verb-refusal.js';

export function outputFormats(command: string): string[] {
  return ['text', 'json', 'brief', 'markdown', ...command === 'config' ? ['md'] : []];
}

export function validateCliFormat(command: string | undefined, format: string | undefined) {
  if (format !== undefined && !outputFormats(command ?? '').includes(format)) throw new VerbRefusal('Output format must be text or json (brief/markdown alias text)');
}
