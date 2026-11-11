import { operation } from './text.js';
export const renderDecision = (result: unknown): string => operation('task-decision', result);
