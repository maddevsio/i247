/** Older launchers only implement the SHA-only flag. A successful JSON response owns the SHA. */
export function launcherSha(invoke: (args: string[]) => string | undefined): string | undefined {
  let output: string | undefined;
  try { output = invoke(['version', '--format', 'json']); }
  catch { /* The legacy flag also verifies that the launcher can execute. */ }
  if (output === undefined) return invoke(['--version'])?.trim();
  try {
    const facts = JSON.parse(output) as { sha?: unknown } | null;
    return typeof facts?.sha === 'string' ? facts.sha : undefined;
  } catch { return undefined; }
}
