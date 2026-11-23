// @ts-check

/** @type {Parameters<import('oxlint/plugins-dev').RuleTester['run']>[1]} */
const sideEffectEntry = {
  meta: {
    messages: { sideEffectOnly: 'Command entry must be side-effect-only (no exports).' },
  },
  create(context) {
    return {
      Program(program) {
        for (const node of program.body) {
          if (node.type.startsWith('Export') || node.type === 'TSExportAssignment') {
            context.report({ node, messageId: 'sideEffectOnly' });
          }
        }
      },
    };
  },
};

export default {
  meta: { name: 'i247-structure' },
  rules: { 'side-effect-entry': sideEffectEntry },
};
