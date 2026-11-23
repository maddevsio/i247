const ansiEscapeCode = 27;
const ansiColorSequence = new RegExp(`${String.fromCharCode(ansiEscapeCode)}\\[[0-9;]*m`, 'g');

export function stripAnsiColor(text: string): string {
  return text.replace(ansiColorSequence, '');
}
