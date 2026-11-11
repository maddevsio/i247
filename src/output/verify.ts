import { operation } from './text.js';
export const renderVerification = (result: unknown): string => operation('verify', result);
