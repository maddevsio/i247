import { registerCommand } from '../registration.js';
import metadata from './metadata.json' with { type: 'json' };
const load = async () => { const owner = await import('../../cli/runtime.js'); return owner.runCliRuntime; };
registerCommand({ ...metadata, load });
registerCommand({ ...metadata, name: 'harness-install', hidden: true, load });
