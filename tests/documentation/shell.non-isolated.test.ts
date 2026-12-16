import { expect, it } from 'vitest';
import { shellCommands } from '../../tools/documentation/shell.ts';
it('splits unquoted chains and strips comments without losing quoted or escaped words', () => {
  expect(shellCommands('i247 help&&make check;make quick||i247 help|echo done')).toEqual([
    ['i247', 'help'], ['make', 'check'], ['make', 'quick'], ['i247', 'help'], ['echo', 'done'],
  ]);
  expect(shellCommands('echo "a; b | # c" \'d && e\' escaped\\ word # make broken')).toEqual([['echo', 'a; b | # c', 'd && e', 'escaped word']]);
  expect(shellCommands('echo "a\\"b" \'a\\b\' foo#bar \\#literal')).toEqual([['echo', 'a"b', 'a\\b', 'foo#bar', '#literal']]);
  expect(shellCommands('echo end\\')).toEqual([['echo', 'end\\']]);
  expect(shellCommands('# make broken')).toEqual([]);
  expect(shellCommands(' ; && ')).toEqual([]);
  expect(shellCommands('')).toEqual([]);
});
