import { expect, it } from 'vitest';
import { makeCommandErrors } from '../../tools/documentation/make-command.ts';
it('separates required, attached and optional numeric GNU Make operands from targets', () => {
  for (const args of [
    ['-C', '/tmp/project', '-f', 'Other.mk', '-I', 'include', 'check'],
    ['--directory', '/tmp/project', '--makefile', 'Other.mk', '--eval', 'X:=value', 'check'],
    ['-C/tmp/project', '-fOther.mk', '--file=Other.mk', '--directory=/tmp/project', 'check'],
    ['-sC', '/tmp/project', '-sj', '4', '-l', '2.5', '--jobs', '2', '--load-average', '3', 'check'],
    ['-j4', '--jobs=4', '--max-load=2', '--silent', 'check'],
    ['-s', '-j', 'check'], ['--jobs', 'check'], ['-j'], ['--jobs'],
    ['-o', 'old', '-W', 'new', '-E', 'X:=value', 'check'],
    ['MODE=value', '$TARGET', 'check'], ['--', '-special'],
  ]) expect(makeCommandErrors(args, ['check', '-special'])).toEqual([]);
  expect(makeCommandErrors(['-C', 'dir', 'broken'], ['check'])).toEqual(['Unknown Make target: broken']);
  expect(makeCommandErrors(['--', '-broken'], ['check'])).toEqual(['Unknown Make target: -broken']);
  expect(makeCommandErrors(['-C'], [])).toEqual(['Missing Make option operand: -C']);
  expect(makeCommandErrors(['--directory'], [])).toEqual(['Missing Make option operand: --directory']);
});
