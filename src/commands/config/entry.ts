import { z } from 'zod';
import { VerbRefusal } from '../../model/verb-refusal.js';
import { quotaSelectors } from '../../capacity/source-selection.js';
import { registerCommand } from '../registration.js';
import metadata from './metadata.json' with { type: 'json' };
registerCommand({ ...metadata, fields: { ...quotaSelectors, bindings: z.boolean().optional() }, load: async () => {
  const owner = await import('../../cli/config-cli.js');
  return context => {
    if (context.name === 'check' && context.values.bindings === true) {
      return import('../../cli/config-bindings/bindings.js')
        .then(({ reportBindings }) => reportBindings(context.values.config!, context.output, { ade: quotaSelectors.ade.parse(context.values.ade), native: context.values.native }));
    }
    if (context.values.ade || context.values.native) throw new VerbRefusal('Quota source selectors require config check --bindings');
    return owner.runConfigCli(context);
  };
} });
