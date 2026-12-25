import { jsonIndentation } from '../output/json.js';
import { discoverConfig } from '../config/discovery.js';
import { validateCliFormat } from './formats.js';
import { cliOptions } from './command-schema.js';
import { parseArgs, type ParseArgsConfig } from 'node:util';
import { validatedRequest }  from './request.js';
import { VerbRefusal } from '../model/verb-refusal.js';

export function cliInput(args: string[], write: (text: string) => void, validate = false) {
  const options = { args, allowPositionals: true, options: cliOptions() } satisfies ParseArgsConfig;
  const selected = parseArgs({ ...options, strict: false }).positionals[0];
  options.options = cliOptions(selected ?? '');
  const { values: flags, positionals } = parseArgs(options);
  const [command] = positionals;
  const values = flags as CliFlags;
  const defaultConfig = values['default-config'] === undefined ? undefined : discoverConfig(process.cwd());
  delete values['default-config'];

  validateCliFormat(command, values.format);
  const request = { ...validatedRequest(validate, command, flags, positionals, defaultConfig) };
  Object.keys(values).forEach(key => { delete values[key as keyof CliFlags]; });
  Object.assign(values, request);
  delete values.input;
  const explicitConfig = values.config;
  values.config ??= defaultConfig;
  if (!values.help && !values.schema && (command === 'task-update' || command === 'task-decision')) {
    positionals.splice(0, 1, 'github-call', command === 'task-update' ? 'github.update' : 'github.decision');
  }
  if (values.wait && command !== 'ci-status') throw new VerbRefusal('--wait requires ci-status');
  const output = (result: unknown, render: () => string, spaces: number | undefined = jsonIndentation) => write(values.format === 'json' ? `${JSON.stringify(result, null, spaces)}\n` : render());
  return { values, explicitConfig, positionals, command: positionals[0], name: positionals[1], write, output };
}
export type CliContext = ReturnType<typeof cliInput>;

type CliValues = CliContext['values'];

export function requireCliOptions<K extends keyof CliValues>(context: CliContext, required: K[], allowed: string[], message: string) {
  const { values, positionals } = context;
  if (required.some(key => !values[key]) || positionals.length !== 1 || Object.keys(values).some(key => !allowed.includes(key))) throw new VerbRefusal(message);
  return values as CliValues & { [P in K]-?: NonNullable<CliValues[P]> };
}

type CliFlags = Record<string, string | boolean | undefined> & Partial<Record<
  // project is populated by selectInstallation after request validation.
  'artifact' | 'release' | 'package-version' | 'repo' |
  'ade' | 'instance-id' | 'lane' | 'provider' | 'key' | 'value' | 'runtime' | 'target-role' | 'target-session' | 'summary' | 'verdict' | 'notes' | 'row' | 'status' | 'problem' | 'class' | 'fixed-by' | 'found-in' | 'priority' | 'state' | 'max' | 'issues' | 'title' | 'parent' | 'depends' | 'blocks' | 'prose-file' | 'expected-body-hash' | 'expected-merge' | 'expected-base' | 'after-run' | 'input-file' | 'attachments' | 'format' | 'issue' | 'sha' | 'run' | 'ref' | 'mode' | 'pr' | 'config' | 'role' | 'session' | 'project' | 'revision' | 'check' | 'checkout' | 'input' | 'input-format' | 'text' | 'default-config' | 'tag' | 'tags' | 'id' | 'replacement-id' | 'type' | 'plan' | 'digest' | 'check-plan' | 'check-startup', string>> & Partial<Record<'native' | 'refresh' | 'retry' | 'quiet' | 'help' | 'schema' | 'dry-run' | 'wait' | 'apply' | 'rollback', boolean>>;
