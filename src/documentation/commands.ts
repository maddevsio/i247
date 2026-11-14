import { parseArgs } from 'node:util';
import { commandCatalog } from '../cli/command-catalog.js';
import { commandFields, commandSchema, cliOptions } from '../cli/command-schema.js';
import { positionalRequest } from '../cli/cli-positionals.js';

/** Check vocabulary everywhere and production request schemas on runnable examples. */
export function documentedCommandErrors(line: string, targets: string[], complete: boolean): string[] {
  const tokens = line.match(/"[^"]*"|'[^']*'|\S+/g) ?? [];
  const at = tokens.findIndex((token, index) => /(?:^|\/)i247$|^make$|^gmake$/.test(token) && (index === 0 || /^(?:\||&&|;|\$|sudo|time)$|^[A-Za-z_]\w*=/.test(tokens[index - 1])));
  if (at < 0) return [];
  const [program, verb, ...args] = tokens.slice(at);
  if (program.endsWith('make')) return tokens.slice(at + 1).filter(token => !/^[-$]|=/.test(token) && !targets.includes(token)).map(token => `Unknown Make target: ${token}`);
  if (!verb || verb === 'help' || verb.startsWith('<')) return [];
  if (verb.startsWith('--')) return flagNames([verb, ...args]).filter(flag => !Object.hasOwn(cliOptions(), flag)).map(flag => `Unknown CLI flag: --${flag}`);
  if (!commandCatalog.some(entry => entry.name === verb)) return [`Unknown i247 verb: ${verb}`];
  const flags = flagNames(args);
  const fields = commandFields(verb);
  const common = ['help', 'schema', 'input', 'input-format'];
  const errors = flags.filter(flag => !Object.hasOwn(fields, flag) && !common.includes(flag)).map(flag => `Unknown ${verb} flag: --${flag}`);
  if (!complete || errors.length || flags.some(flag => ['help', 'schema'].includes(flag))) return errors;
  if (flags.includes('input')) return ['role', 'session'].filter(name => Object.hasOwn(fields, name) && !fields[name].isOptional() && !flags.includes(name)).map(name => `Missing ${verb} flag: --${name}`);
  return requestErrors(verb, args);
}

function requestErrors(verb: string, args: string[]): string[] {
  try {
    const { values, positionals } = parseArgs({ args: [verb, ...args.map(token => token.replace(/^(?:"(.*)"|'(.*)')$/, '$1$2'))], options: cliOptions(verb), allowPositionals: true });
    const request = positionalRequest(verb, values, positionals);
    const result = commandSchema(verb).safeParse(request);
    // Regex constraints validate illustrative IDs/SHA values at execution, not doc placeholders.
    return result.success ? [] : result.error.issues.filter(issue => issue.code !== 'invalid_format').map(issue => `${verb}: ${issue.path.join('.')}: ${issue.message}`);
  } catch (error) {
    return [String(error)];
  }
}

function flagNames(tokens: string[]): string[] {
  return tokens.map(token => token.replace(/^\[|\]$/g, '')).filter(token => token.startsWith('--')).map(token => token.split('=')[0].slice(2));
}
