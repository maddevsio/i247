import { expect, it, vi } from 'vitest';
import * as owner from '../../src/quality/conflict-hotspots.js';
import { runCli } from '../../src/cli/cli.js';
import { assertBudget } from '../fixtures/github-budget.js';

it.each(['text', 'json'])('renders the hotspot report as %s through its own registration', async format => {
  const result = { since: '1d', files: [{ file: 'src/shared.ts', count: 2 }] };
  const read = vi.spyOn(owner, 'conflictHotspots').mockReturnValue(result);
  try {
    let output = '';
    await assertBudget('local conflict hotspots', () => runCli(['conflict-hotspots', '--since', '1d', '--format', format], text => { output += text; }));
    expect(read).toHaveBeenCalledWith('1d');
    expect(output).toBe(format === 'json' ? JSON.stringify(result, null, 2) + '\n' : '2\tsrc/shared.ts\n');
  } finally { read.mockRestore(); }
});
