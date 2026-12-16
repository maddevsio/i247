import { parseArgs } from 'node:util';
import { commandCatalog } from '../../src/cli/command-catalog.js';
import { commandFields, commandSchema, cliOptions } from '../../src/cli/command-schema.js';
import { positionalRequest } from '../../src/cli/positionals.js';
import { makeCommandErrors } from './make-command.js';
import { shellCommands } from './shell.js';

/** Check every invocation in a shell chain, preserving quoted arguments and comments. */
export function documentedCommandErrors(line: string, targets: string[], complete: boolean): string[] {
  return shellCommands(line).flatMap(tokens => {
    let at = 0;
    while (at < tokens.length && (/^[A-Za-z_]\w*=/.test(tokens[at]) || ['$', 'env', 'sudo', 'time'].includes(tokens[at]))) at++;
    const program = tokens[at] ?? '';
    if (!/(?:^|\/)(?:i247|g?make)$/.test(program)) return [];
    const args = tokens.slice(at + 1);
    return program.endsWith('make') ? makeCommandErrors(args, targets) : i247Errors(args, complete);
  });
}

function i247Errors(args: string[], complete: boolean): string[] {
  try {
    // Use the CLI's option types to find the verb even when startup selectors precede it.
    const { positionals } = parseArgs({ args, options: cliOptions(), strict: false, allowPositionals: true });
    const verb = positionals[0];
    if (verb === '...' || verb?.startsWith('<')) return [];
    const flags = flagNames(args);
    if (!verb || verb === 'help') {
      const errors = flags.filter(flag => !Object.hasOwn(cliOptions(), flag)).map(flag => `Unknown CLI flag: --${flag}`);
      if (!errors.length) parseArgs({ args, options: cliOptions(), allowPositionals: true });
      return errors;
    }
    if (!commandCatalog.some(entry => entry.name === verb)) return [`Unknown i247 verb: ${verb}`];
    const fields = commandFields(verb);
    const common = ['help', 'schema', 'input', 'input-format'];
    const errors = flags.filter(flag => !Object.hasOwn(fields, flag) && !common.includes(flag)).map(flag => `Unknown ${verb} flag: --${flag}`);
    if (!complete || errors.length || flags.some(flag => ['help', 'schema'].includes(flag))) return errors;
    if (flags.includes('input')) return ['role', 'session'].filter(name => Object.hasOwn(fields, name) && !fields[name].isOptional() && !flags.includes(name)).map(name => `Missing ${verb} flag: --${name}`);
    return requestErrors(verb, args);
  } catch (error) {
    return [String(error)];
  }
}

function requestErrors(verb: string, args: string[]): string[] {
  const { values, positionals } = parseArgs({ args, options: cliOptions(verb), allowPositionals: true });
  const request = positionalRequest(verb, values, positionals);
  const result = commandSchema(verb).safeParse(request);
  // Regex constraints validate illustrative IDs/SHA values at execution, not doc placeholders.
  return result.success ? [] : result.error.issues.filter(issue => issue.code !== 'invalid_format').map(issue => `${verb}: ${issue.path.join('.')}: ${issue.message}`);
}

function flagNames(tokens: string[]): string[] {
  return tokens.map(token => token.replace(/^\[|\]$/g, '')).filter(token => token.startsWith('--')).map(token => token.split('=')[0].slice('--'.length));
}
