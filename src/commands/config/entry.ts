import { z } from 'zod';
import { registerCommand } from '../registration.js';
import metadata from './metadata.json' with { type: 'json' };
registerCommand({ ...metadata, fields: { bindings: z.boolean().optional() }, load: async () => {
  const owner = await import('../../cli/config-cli.js');
  return context => {
    if (context.name === 'check' && context.values.bindings === true) {
      return import('../../cli/config-bindings/bindings.js')
        .then(({ reportBindings }) => reportBindings(context.values.config!, context.output));
    }
    return owner.runConfigCli(context);
  };
} });
