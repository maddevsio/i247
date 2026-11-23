/** A pending or blocked verdict never implies success or failure. */
export function verdictText(verdict: string): string {
  switch (verdict) {
    case 'passed': return '✅';
    case 'failed': return '❌';
    case 'unknown': return '❔ missing';
    default: return `❔ ${verdict}`;
  }
}
