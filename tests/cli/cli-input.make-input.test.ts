import { expect, it } from 'vitest';
import { cliInput } from '../../src/cli/cli-input.js';
import { literalText } from '../fixtures/literal-text.js';

it('parses literal flag text without environment interpolation or Make expansion', () => {
  for (const command of ['task-result', 'task-new', 'finding']) {
    const { values } = cliInput([command, '--title', literalText, '--summary', literalText, '--project', literalText], () => {});
    expect(values).toMatchObject({ title: literalText, summary: literalText, project: literalText });
  }
});
