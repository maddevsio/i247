import { expect, it, vi } from 'vitest';
import * as owner from '../../src/quality/conflict-hotspots.js';
import { invokeMain } from '../fixtures/main-fixture.js';

it.each(['text', 'json'])('renders the hotspot report as %s through its own registration', async format => {
  const result = { since: '1d', files: [{ file: 'src/shared.ts', count: 2 }] };
  const read = vi.spyOn(owner, 'conflictHotspots').mockReturnValue(result);
  try {
    const invocation = await invokeMain(['conflict-hotspots', '--since', '1d', '--format', format]);
    expect(invocation.status).toBe(0);
    expect(read).toHaveBeenCalledWith('1d');
    expect(invocation.stdout).toBe(format === 'json' ? JSON.stringify(result, null, 2) + '\n' : '2\tsrc/shared.ts\n');
  } finally { read.mockRestore(); }
});
