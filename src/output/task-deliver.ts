import { operation } from './text.js';
export const renderDelivery = (result: unknown): string => operation('task-deliver', result);
