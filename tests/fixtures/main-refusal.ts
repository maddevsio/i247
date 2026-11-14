import { expect } from 'vitest';

export function expectSingleRefusal(result: { status: number | null; stdout: unknown; stderr: unknown }) {
  expect(result.status).toBe(2);
  expect(result.stdout).toBe('');
  expect(String(result.stderr).trim().split('\n')).toHaveLength(2);
  expect(result.stderr).toContain('github calls: 0 (writes 0) · REST 0 · GraphQL 0 · graphql points: 0\n');
}
