import { expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseDocument } from 'yaml';
import { parseConfig } from '../../src/config/config.js';

it.each([
  ['forged review evidence', /stages.implementation.criteria.*cannot produce TASK-REVIEW/, (config: ReturnType<typeof parseDocument>) => {
    config.setIn(['workflow', 'stages', 'implementation', 'criteria'], ['TASK-IMPL', 'TASK-REVIEW']);
  }],
  ['evidence declared on delivery', /stages.delivery.criteria.*cannot produce TASK-CHECK/, (config: ReturnType<typeof parseDocument>) => {
    config.setIn(['workflow', 'stages', 'delivery', 'criteria'], ['TASK-CHECK']);
  }],
  ['evidence declared on a terminal stage', /stages.done.criteria: Terminal stages cannot produce evidence/, (config: ReturnType<typeof parseDocument>) => {
    config.setIn(['workflow', 'stages', 'done', 'criteria'], ['TASK-CHECK']);
  }],
  ['missing independent review', /stages: Missing independent review stage/, (config: ReturnType<typeof parseDocument>) => {
    config.deleteIn(['workflow', 'stages', 'review']);
    config.setIn(['workflow', 'stages', 'ci', 'transitions', 0, 'to'], 'acceptance');
  }],
  ['missing base refresh', /stages.delivery.transitions: Missing transition for base-ci-refresh-required/, (config: ReturnType<typeof parseDocument>) => {
    config.deleteIn(['workflow', 'stages', 'delivery', 'transitions', 1]);
  }],
  ['same-revision decision reversal', /stages.review.transitions.*require implementation/, (config: ReturnType<typeof parseDocument>) => {
    config.setIn(['workflow', 'stages', 'review', 'transitions', 1, 'to'], 'ci');
  }],
  ['same-revision acceptance reversal', /stages.acceptance.transitions.*require implementation/, (config: ReturnType<typeof parseDocument>) => {
    config.setIn(['workflow', 'stages', 'acceptance', 'transitions', 1, 'to'], 'review');
  }],
] as const)('refuses %s in a declarative route', (_name, diagnostic, edit) => {
  const yaml = parseDocument(readFileSync('i247.bootstrap.yaml', 'utf8'));
  edit(yaml);
  expect(() => parseConfig(yaml.toJS())).toThrow(diagnostic);
});
