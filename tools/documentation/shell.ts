/** Tokenize documented shell words and chains without executing substitutions or commands. */
export function shellCommands(source: string): string[][] {
  const commands: string[][] = [[]];
  let word = '';
  let quote = '';
  let escaped = false;
  const flush = () => {
    if (!word) return;
    commands.at(-1)!.push(word);
    word = '';
  };
  for (const char of source) {
    if (escaped) { word += char; escaped = false; continue; }
    if (char === '\\' && quote !== "'") { escaped = true; continue; }
    if (quote) { if (char === quote) quote = ''; else word += char; continue; }
    if (char === '"' || char === "'") { quote = char; continue; }
    if (char === '#' && !word) break;
    if (/[;&|]/.test(char)) { flush(); commands.push([]); continue; }
    if (/\s/.test(char)) { flush(); continue; }
    word += char;
  }
  if (escaped) word += '\\';
  flush();
  return commands.filter(command => command.length);
}
