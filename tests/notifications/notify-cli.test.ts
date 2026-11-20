import { expect, it, vi } from 'vitest';
import { notifyCli } from '../../src/notifications/notify-cli.js';
import { selectedCliInput as cliInput } from '../fixtures/input/selected-cli.js';
import * as configFile from '../../src/config/config-file.js';
import * as notifyOwner from '../../src/notifications/notify.js';
import { scheduleFixture } from '../fixtures/schedule-fixture.js';

it('passes trusted selectors to the owner and renders text and JSON', async () => {
  const { config, directory } = scheduleFixture();
  vi.spyOn(configFile, 'loadConfig').mockReturnValue(config);
  const notify = vi.spyOn(notifyOwner, 'notify').mockResolvedValue({ version: 1, kind: 'notification', to: 'owner', status: 'sent' });
  try {
    const { runCli } = await import('../../src/cli/cli.js');
    for (const format of ['text', 'json']) {
      const write = vi.fn<(text: string) => void>();
      await runCli(['notify', '--config', 'fixture', '--role', 'supervisor', '--session', 'actual-session', '--to', 'owner', '--text', 'Attention', '--format', format], write);
      expect(notify).toHaveBeenLastCalledWith(config, 'example', 'supervisor', 'actual-session', 'Attention');
      expect(write.mock.calls[0][0]).toContain(format === 'json' ? '"status": "sent"' : 'sent · owner');
    }
    await expect(notifyCli(cliInput(['notify'], vi.fn()))).rejects.toThrow('notify requires');
    await expect(notifyCli(cliInput(['notify', '--config', 'fixture', '--role', 'supervisor', '--session', 's', '--to', 'other', '--text', 'test'], vi.fn()))).rejects.toThrow('notify supports');
  } finally { vi.restoreAllMocks(); directory.remove(); }
});
