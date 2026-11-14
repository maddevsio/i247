import { htmlOutput } from '../output/html-output.js';
import { validateCliFormat } from './cli-formats.js';
import { cliOptions } from './command-schema.js';
import { parseArgs, type ParseArgsConfig } from 'node:util';
import { validatedRequest }  from './cli-request.js';
import { VerbRefusal } from './verb-refusal.js';

export function cliInput(args: string[], write: (text: string) => void, validate = false) {
  const options = { args, allowPositionals: true, options: cliOptions() } satisfies ParseArgsConfig;
  const selected = parseArgs({ ...options, strict: false }).positionals[0];
  if (selected === 'task-result') throw new VerbRefusal('task-result was renamed; use i247 task-impl');
  options.options = cliOptions(selected ?? '');
  const { values: flags, positionals } = parseArgs(options);
  const [command] = positionals;
  const values = flags as CliFlags;
  const defaultConfig = values['default-config'];
  delete values['default-config'];

  if ([values.role, values['target-role']].includes('root')) throw new VerbRefusal('Role root was renamed; use supervisor');
  if (values.project === 'sample') throw new VerbRefusal('--project sample was renamed; use --project i247');
  validateCliFormat(command, values.format);
  const request = { ...validatedRequest(validate, command, flags, positionals, defaultConfig) };
  Object.keys(values).forEach(key => { delete values[key as keyof CliFlags]; });
  Object.assign(values, request);
  delete values.input;
  values.config ??= defaultConfig;
  if (!values.help && !values.schema && (command === 'task-update' || command === 'task-decision')) {
    positionals.splice(0, 1, 'github-call', command === 'task-update' ? 'github.update' : 'github.decision');
  }
  const output = (result: unknown, render: () => string, spaces: number | undefined = 2) => write(values.format === 'html' ? htmlOutput(command, result, { config: values.config, project: values.project }) : values.format === 'json' ? `${JSON.stringify(result, null, spaces)}\n` : render());
  if (values.wait && command !== 'ci-status') throw new VerbRefusal('--wait requires ci-status');
  return { values, positionals, command: positionals[0], name: positionals[1], write, output };
}
export type CliContext = ReturnType<typeof cliInput>;

type CliValues = CliContext['values'];

export function requireCliOptions<K extends keyof CliValues>(context: CliContext, required: K[], allowed: string[], message: string) {
  const { values, positionals } = context;
  if (required.some(key => !values[key]) || positionals.length !== 1 || Object.keys(values).some(key => !allowed.includes(key))) throw new VerbRefusal(message);
  return values as CliValues & { [P in K]-?: NonNullable<CliValues[P]> };
}

type CliFlags = Record<string, string | boolean | undefined> & Partial<Record<
  'lane' | 'provider' | 'key' | 'value' | 'runtime' | 'target-role' | 'target-session' | 'summary' | 'verdict' | 'notes' | 'row' | 'status' | 'problem' | 'class' | 'fixed-by' | 'found-in' | 'priority' | 'state' | 'max' | 'title' | 'parent' | 'depends' | 'blocks' | 'prose-file' | 'expected-body-hash' | 'input-file' | 'attachments' | 'format' | 'issue' | 'sha' | 'run' | 'ref' | 'mode' | 'pr' | 'config' | 'db' | 'role' | 'session' | 'project' | 'task' | 'revision' | 'check' | 'checkout' | 'input' | 'input-format' | 'text' | 'default-config' | 'tag' | 'tags' | 'id' | 'replacement-id' | 'type' | 'plan' | 'digest', string>> & Partial<Record<'retry' | 'quiet' | 'help' | 'schema' | 'dry-run' | 'wait' | 'apply' | 'rollback', boolean>>;
