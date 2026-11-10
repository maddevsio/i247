import { McpServer } from '@modelcontextprotocol/server';
import { callTool, type FactoryTool } from './tools.js';

export function createMcpServer(tools: FactoryTool[]): McpServer {
  const server = new McpServer({ name: 'project-24-7', version: '0.1.0' });
  for (const tool of tools) {
    server.registerTool(tool.name, { description: tool.description, inputSchema: tool.inputSchema }, async (input) => {
      try {
        const result = callTool(tools, tool.name, input);
        return { content: [{ type: 'text' as const, text: JSON.stringify(result) }] };
      } catch (error) {
        return { content: [{ type: 'text' as const, text: String(error) }], isError: true };
      }
    });
  }
  return server;
}
