// GNU Make's option operands are not target names (make --help owns this vocabulary).
const operands = new Set(['directory', 'eval', 'file', 'makefile', 'include-dir', 'old-file', 'assume-old', 'what-if', 'new-file', 'assume-new']);
const numeric = new Set(['jobs', 'load-average', 'max-load']);

/** Resolve targets after options, their operands and variable assignments. */
export function makeCommandErrors(args: string[], targets: string[]): string[] {
  const errors: string[] = [];
  let options = true;
  for (let index = 0; index < args.length; index++) {
    const token = args[index];
    if (options && token === '--') { options = false; continue; }
    if (options && token.startsWith('-')) {
      const operand = optionOperand(token, args[index + 1]);
      if (typeof operand === 'string') errors.push(operand); else index += operand;
      continue;
    }
    if (!/^\$|=/.test(token) && !targets.includes(token)) errors.push(`Unknown Make target: ${token}`);
  }
  return errors;
}

function optionOperand(token: string, next: string | undefined): number | string {
  const name = token.slice('--'.length);
  if (token.startsWith('--')) {
    if (operands.has(name)) return next === undefined ? `Missing Make option operand: ${token}` : 1;
    return numeric.has(name) && /^\d+(?:\.\d+)?$/.test(next ?? '') ? 1 : 0;
  }
  const shortOptions = token.slice(1);
  const required = /[CEfIoW]/.exec(shortOptions);
  if (required) {
    if (required.index !== shortOptions.length - 1) return 0;
    return next === undefined ? `Missing Make option operand: ${token}` : 1;
  }
  return /[jl]$/.test(token) && /^\d+(?:\.\d+)?$/.test(next ?? '') ? 1 : 0;
}
