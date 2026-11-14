import { ciApi, CiApiError } from './ci-api.js';
import type { CiEvidence } from './ci-evidence.js';

/** Only observe check output for jobs already verified by the CI identity reader. */
export function reportTestProgress(snapshot: CiEvidence, progress: (line: string) => void, reported: Set<string>) {
  if (!snapshot.repository) return;
  for (const job of snapshot.jobs) {
    const id = job.check_run_url?.match(/\/check-runs\/([1-9][0-9]*)$/)?.[1];
    if (!id || job.status !== 'in_progress') continue;
    try {
      const check = ciApi(`repos/${snapshot.repository}/check-runs/${id}`) as { output?: { summary?: string } };
      const line = check.output?.summary;
      if (line?.startsWith('files ') && !reported.has(line)) {
        reported.add(line);
        progress(`CI tests · ${line}\n`);
      }
    } catch (error) {
      if (!(error instanceof CiApiError)) throw error;
    }
  }
}
