import { registerCommand } from '../registration.js';

registerCommand({
  name: 'conflict-hotspots', order: 36, inputs: '--since duration', permission: null,
  description: 'Count files with manual merge resolutions over a Git history window',
  load: async () => {
    const owner = await import('../../quality/conflict-hotspots.js');
    return context => {
      const result = owner.conflictHotspots(String(context.values.since));
      context.output(result, () => result.files.map(row => `${row.count}\t${row.file}\n`).join(''));
    };
  },
});
