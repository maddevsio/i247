import { expect, it } from 'vitest';
import { documentedCommandErrors as errors } from '../../src/documentation/commands.ts';
it('validates verbs, flags and required fields without executing examples', () => {
  expect(errors('', [], true)).toEqual([]);
  expect(errors('gh variable set CI_RUNS_ON --repo maddevsio/i247 --body data', [], true)).toEqual([]);
  expect(errors('FLAG=1 make check', ['check'], true)).toEqual([]);
  expect(errors('echo data | i247 help', [], true)).toEqual([]);
  expect(errors('other program', [], true)).toEqual([]);
  for (const line of ['i247', 'i247 help', 'i247 --help', 'i247 <verb> --help', 'i247 task-start --help', 'i247 task-start --schema', 'i247 task-start --role implementer --session worker --input request.md']) expect(errors(line, [], true)).toEqual([]);
  expect(errors('i247 task-start --input request.md', [], true)).toContain('Missing task-start flag: --role');
  expect(errors('i247 task-status --input request.json', [], true)).toEqual([]);
  expect(errors('i247 --invented', [], true)).toEqual(['Unknown CLI flag: --invented']);
  expect(errors('i247 task-status [--invented]', [], false)).toEqual(['Unknown task-status flag: --invented']);
  expect(errors('i247 invented', [], false)).toEqual(['Unknown i247 verb: invented']);
  expect(errors('i247 task-status --invented=x', [], false)).toEqual(['Unknown task-status flag: --invented']);
  expect(errors('/runtime/bin/i247 task-status --project example --issue 3', [], true)).toEqual([]);
  expect(errors('i247 task-start', [], true).some(error => error.includes('session'))).toBe(true);
  expect(errors('i247 task-start', [], false)).toEqual([]);
  expect(errors('i247 config --input request.json', [], true)).toEqual([]);
  expect(errors('i247 config reference', [], true)).toEqual([]);
  expect(errors('i247 config unknown', [], true).length).toBeGreaterThan(0);
  expect(errors('i247 adr new --project example', [], true).join()).toContain('title');
  expect(errors('i247 adr show --project example', [], true).join()).toContain('id');
  expect(errors('i247 task-status --project', [], true).join()).toContain('argument');
  expect(errors('i247 task-status --project example --issue N', [], true)).toEqual([]);
  expect(errors('i247 task-impl --project example --role implementer --session worker --issue 1 --pr 1', [], true).join()).toContain('summary');
  expect(errors('i247 adr show one two three --project example', [], true).join()).toContain('positionals');
  expect(errors('make -s setup PHASE=gates', ['setup'], true)).toEqual([]);
  expect(errors('gmake invented', [], true)).toEqual(['Unknown Make target: invented']);
});

it('validates verbs and required flags after startup --config', () => {
  for (const startup of ['--config factory.yaml', '--config=factory.yaml', '--config "path with spaces/factory.yaml" --quiet']) {
    expect(errors(`i247 ${startup} task-status --project example --issue 1`, [], true)).toEqual([]);
    expect(errors(`i247 ${startup} invented`, [], true)).toEqual(['Unknown i247 verb: invented']);
    expect(errors(`i247 ${startup} task-status --invented`, [], true)).toContain('Unknown task-status flag: --invented');
    expect(errors(`i247 ${startup} task-status --project example`, [], true).join()).toContain('issue');
  }
  expect(errors('i247 --config', [], true).join()).toContain('argument');
  expect(errors('i247 --config factory.yaml config reference', [], true)).toEqual([]);
  expect(errors('FLAG=1', [], true)).toEqual([]);
  expect(errors('env FLAG=1 i247 help', [], true)).toEqual([]);
  expect(errors('/runtime/bin/i247 --config factory.yaml ...', [], false)).toEqual([]);
  expect(errors('/checkout/bin/i247 <verb> --flag value', [], false)).toEqual([]);
});
it('accepts Make option operands and ignores shell comments', () => {
  expect(errors('make -C . -f Makefile --jobs 2 check # explanatory comment; make invented', ['check'], true)).toEqual([]);
  expect(errors('make --directory=. --file Makefile -I "include directory" check # i247 invented', ['check'], true)).toEqual([]);
  expect(errors('# make invented', [], true)).toEqual([]);
  expect(errors('make -C . invented # explanation', ['check'], true)).toEqual(['Unknown Make target: invented']);
});
it('validates every chained command while preserving quoted separators', () => {
  expect(errors('i247 help && i247 invented; make broken || i247 task-status --project example', ['check'], true).join()).toContain('issue');
  expect(errors('i247 help&&i247 invented;make broken|i247 invented-again', ['check'], true)).toEqual([
    'Unknown i247 verb: invented', 'Unknown Make target: broken', 'Unknown i247 verb: invented-again',
  ]);
  expect(errors("i247 task-new --state auto --project example --role coordinator --session worker --title 'a; i247 invented # text' --input-file task.md --priority medium && make check", ['check'], true)).toEqual([]);
});
