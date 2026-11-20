import { expect } from 'vitest';

/** Vitest returns opaque matcher objects through an API typed as any. */
export const asymmetric: {
  any(constructor: unknown): unknown;
  anything(): unknown;
  stringContaining(expected: string): unknown;
  stringMatching(expected: string | RegExp): unknown;
  objectContaining(expected: object): unknown;
  arrayContaining(expected: unknown[]): unknown;
  closeTo(expected: number, precision?: number): unknown;
} = expect;
