/** A pending or blocked verdict never implies success or failure. */
export function verdictText(verdict: string): string {
  return verdict === 'passed' ? '✅' : verdict === 'failed' ? '❌' : verdict === 'unknown' ? '❔ missing' : `❔ ${verdict}`;
}
