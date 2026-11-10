import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { createMcpServer } from './mcp.js';
import type { FactoryTool } from './tools.js';

export function startMcp(tools: FactoryTool[], close: () => void): void {
  serveStdio(() => {
    const server = createMcpServer(tools);
    server.server.onclose = close;
    return server;
  });
}
