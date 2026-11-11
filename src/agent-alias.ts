/** Public agent identity is stable within the issue's work cycle. */
export function agentAlias(role: string, issue: number, cycle: number) {
  return `${role}-${issue}${cycle > 1 ? `-c${cycle}` : ''}`;
}
