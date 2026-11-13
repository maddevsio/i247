import type { projectBoard } from '../board/board.js';
import type { FactoryConfig } from '../config/config.js';
import { currentThrottle } from './throttle-runtime.js';

/** Projection only; the transport reader and task ordering remain owned by board. */
export function throttleBoard(config: FactoryConfig, projectId: string, board: ReturnType<typeof projectBoard>) {
  const throttling = currentThrottle(config, projectId);
  return throttling === undefined ? board : { ...board, throttling };
}
