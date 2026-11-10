import { mkdtempSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { expect, it } from 'vitest';

it('exchanges MCP with real Node and Make processes without stdout pollution', async () => {
  execFileSync('npm', ['run', 'build'], { stdio: 'pipe' });
  const root = mkdtempSync(join(tmpdir(), 'factory-stdio-'));
  const database = join(root, 'persisted.sqlite');
  const common = ['--config', 'examples/factory.yaml', '--db', database, '--role', 'coordinator', '--session', 'stdio-director', 'serve'];
  const commands = [
    { command: process.execPath, args: ['dist/main.js', ...common] },
    { command: 'make', args: ['--no-print-directory', 'mcp', `DB=${database}`, 'SESSION=make-director'] },
  ];
  try {
    for (const [index, command] of commands.entries()) {
      const client = new Client({ name: 'stdio-acceptance', version: '1' });
      const transport = new StdioClientTransport({ ...command, stderr: 'pipe' });
      await client.connect(transport);
      try {
        expect((await client.listTools()).tools.some((tool) => tool.name === 'task.create')).toBe(true);
        expect((await client.listTools()).tools.some((tool) => tool.name === 'work.submit')).toBe(false);
        const create = await client.callTool({ name: 'task.create', arguments: { requestId: 'stdio-persist', projectId: 'sample', processId: 'feature', title: 'Persist between MCP processes' } });
        expect(create.isError).not.toBe(true);
        const current = await client.callTool({ name: 'production.overview', arguments: {} });
        expect(JSON.parse((current.content as { text: string }[])[0].text).tasks).toHaveLength(1);
        if (index === 1) {
          const rejected = await client.callTool({ name: 'launch.request', arguments: { requestId: 'invalid', taskId: 'missing' } });
          expect(rejected.isError).toBe(true);
        }
      } finally {
        await client.close();
      }
    }
  } finally {
    rmSync(root, { recursive: true });
  }
}, 30000);
