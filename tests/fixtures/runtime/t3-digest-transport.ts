import { exitSuccess, frame, projectedThread, reply, send } from './t3-transport.js';

export function digestProjection(id: string, observations: object = {}) {
  return { thread: projectedThread(id), runs: [], messages: [], providerThreads: [], providerSessions: [], ...observations };
}

export function digestTransport() {
  reply.thread = id => Response.json({ projection: digestProjection(id) });
  send.mockImplementation((_request, socket) => frame(socket, exitSuccess({ sequence: 42 })));
}
