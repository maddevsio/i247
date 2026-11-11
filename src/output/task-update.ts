import { operation } from './text.js';
export const renderUpdate = (result: unknown): string => operation('task-update', result);
