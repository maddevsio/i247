import { htmlOutput } from './output/html-output.js';
import { parseArgs } from 'node:util';
import { VerbRefusal } from './verb-refusal.js';

export function cliInput(args: string[], write: (text: string) => void) {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: {
    quiet: { type: 'boolean' }, help: { type: 'boolean' }, runtime: { type: 'string' }, 'target-role': { type: 'string' }, 'target-session': { type: 'string' }, summary: { type: 'string' }, verdict: { type: 'string' }, notes: { type: 'string' },

    tag: { type: 'string' }, tags: { type: 'string' }, row: { type: 'string' }, status: { type: 'string' }, problem: { type: 'string' },
    class: { type: 'string' }, 'fixed-by': { type: 'string' }, 'found-in': { type: 'string' },
    type: { type: 'string' }, plan: { type: 'string' }, digest: { type: 'string' }, apply: { type: 'boolean' }, rollback: { type: 'boolean' },
    priority: { type: 'string' }, state: { type: 'string' }, max: { type: 'string' }, title: { type: 'string' }, parent: { type: 'string' }, depends: { type: 'string' }, blocks: { type: 'string' }, 'dry-run': { type: 'boolean' },
    'prose-file': { type: 'string' }, 'expected-body-hash': { type: 'string' }, 'input-file': { type: 'string' }, attachments: { type: 'string' }, format: { type: 'string' }, issue: { type: 'string' },
    wait: { type: 'boolean' }, sha: { type: 'string' }, run: { type: 'string' }, ref: { type: 'string' }, mode: { type: 'string' }, pr: { type: 'string' },
    config: { type: 'string' }, db: { type: 'string' }, role: { type: 'string' }, session: { type: 'string' }, project: { type: 'string' },
    task: { type: 'string' }, revision: { type: 'string' }, check: { type: 'string' }, checkout: { type: 'string' },
  } });
  const [command] = positionals;
  if (!values.help && (command === 'task-update' || command === 'task-decision')) {
    positionals.splice(0, 1, 'github-call', command === 'task-update' ? 'github.update' : 'github.decision');
  }
  if ([values.role, values['target-role']].includes('root')) throw new VerbRefusal('Role root was renamed; use supervisor');
  if (values.project === 'sample') throw new VerbRefusal('--project sample was renamed; use --project i247');
  if (values.format !== undefined && !['text', 'json', 'brief', 'markdown', 'html'].includes(values.format)) throw new VerbRefusal('Output format must be text or json (brief/markdown alias text); selected views also support html');
  if (values.format === 'html' && !['capacity', 'board', 'owner-report', 'github-inventory'].includes(command)) throw new VerbRefusal('HTML output supports capacity, board, owner-report and github-inventory only');
  const output = (result: unknown, render: () => string, spaces: number | undefined = 2) => write(values.format === 'html' ? htmlOutput(command, result) : values.format === 'json' ? `${JSON.stringify(result, null, spaces)}\n` : render());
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
