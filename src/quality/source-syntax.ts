import { parseSync } from 'oxc-parser';

/** Structure checks must fail if the parser could not read the complete file. */
export function sourceSyntax(path: string, source: string) {
  const { program, errors } = parseSync(path, source);
  if (errors.length) throw new Error(`Cannot parse ${path}: ${errors.map(error => error.message).join('; ')}`);
  return program;
}
