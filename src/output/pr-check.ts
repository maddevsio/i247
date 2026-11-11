import { operation } from './text.js';
export const renderCheck = (result: unknown): string => operation('pr-check', result);
