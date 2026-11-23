export const jsonIndentation = 2;

export function prettyJson(value: unknown, replace?: ((key: string, value: unknown) => unknown)): string {
  return JSON.stringify(value, replace, jsonIndentation);
}
