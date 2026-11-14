import { markdownLines } from '../cli/markdown-source.js';

export const rowStates = ['open', 'fixing', 'verifying', 'closed'] as const;
const columns = '| # | Problem | Seen | Fix | Status |';
const findingLifecycle = '**Owner:** supervisor.\n\n**Lifecycle of a row:** open → fixing → verifying → closed. Close only after the fix is in every runtime and the triggering path ran live without recurrence for 24 hours, with evidence in the row. A new occurrence reopens the row.\n**This issue** stays open while any row is not closed and reopens on recurrence.\n\n';

/** Keep source spans so updates preserve every other row and all historical evidence. */
export function findingRows(body: string) {
  const lines = markdownLines(body);
  const index = lines.findIndex(row => !row.code && row.line === columns);
  if (index < 0 || lines[index + 1]?.line !== '| --- | --- | --- | --- | --- |') throw new Error('Malformed finding problem table');
  const rows: { id: number; problem: string; seen: string; fix: string; status: string; state: string; occurrences: number; start: number; end: number }[] = [];
  for (const line of lines.slice(index + 2)) {
    if (line.code || !line.line.startsWith('|')) break;
    const cells = line.line.split('|').slice(1, -1).map(cell => cell.trim());
    const status = /^(open|fixing|verifying|closed)\b/.exec(cells[4]);
    if (cells.length !== 5 || !/^[1-9]\d*$/.test(cells[0]) || !Number.isSafeInteger(Number(cells[0])) || !cells.slice(1).every(Boolean) || !status || rows.some(row => row.id === Number(cells[0]))) throw new Error('Malformed finding problem row');
    rows.push({ id: Number(cells[0]), problem: cells[1], seen: cells[2], fix: cells[3], status: cells[4], state: status[1], occurrences: 1 + (cells[2].match(/<br>Occurrence at /g) ?? []).length, start: line.offset, end: line.offset + line.line.length });
  }
  if (!rows.length) throw new Error('Finding problem table is empty');
  return rows;
}

export function rowCell(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('|', '&#124;').replaceAll('\r', '').replaceAll('\n', '<br>');
}

function renderFindingRow(id: number, problem: string, seen: string, fix: string, status: string): string {
  return `| ${id} | ${problem} | ${seen} | ${fix} | ${status} |`;
}

export function newFindingTable(problem: string, seen: string, fix: string): string {
  return `${findingLifecycle}${columns}\n| --- | --- | --- | --- | --- |\n${renderFindingRow(1, problem, seen, fix, 'open')}\n`;
}

/** Status changes are explicit supervisor assertions; closure requires runtime evidence and a quiet day. */
export function updateFindingRow(body: string, rowId: number | undefined, status: string | undefined, problem: string, evidence: string, fixes: string[], now: string) {
  const rows = findingRows(body);
  const row = rows.find(item => item.id === rowId);
  if (rowId !== undefined && !row) throw new Error('Unknown finding row');
  if (status && !row) throw new Error('Status requires ROW');
  const safeEvidence = rowCell(evidence);
  const fix = fixes.join(', ');
  let line: string;
  if (!row) {
    const id = Math.max(...rows.map(item => item.id)) + 1;
    if (!Number.isSafeInteger(id)) throw new Error('Finding row id exceeds safe integer limit');
    line = renderFindingRow(id, rowCell(problem), `${now}; ${safeEvidence}`, fix || '—', 'open');
    const end = rows.at(-1)!.end;
    return body.slice(0, end) + '\n' + line + body.slice(end);
  }
  if (status) {
    requireRowTransition(row, status, now);
    const details = [status === 'verifying' ? `runtime verified at ${now}` : '', safeEvidence].filter(Boolean).join('; ');
    line = renderFindingRow(row.id, row.problem, row.seen, fix || row.fix, `${status}${details ? ` (${details})` : ''}`);
  } else {
    line = renderFindingRow(row.id, row.problem, `${row.seen}<br>Occurrence at ${now}: ${safeEvidence}`, fix ? `${row.fix}, ${fix}` : row.fix, 'fixing');
  }
  return body.slice(0, row.start) + line + body.slice(row.end);
}

function requireRowTransition(row: ReturnType<typeof findingRows>[number], status: string, now: string) {
  if (!(status === 'verifying' && row.state === 'verifying') && rowStates.indexOf(status as typeof rowStates[number]) !== rowStates.indexOf(row.state as typeof rowStates[number]) + 1) {
    const next = rowStates[rowStates.indexOf(row.state as typeof rowStates[number]) + 1] ?? 'none (closed; append an occurrence to reopen)';
    throw new Error(`Invalid finding status transition ${row.state} → ${status}; next allowed: ${next}`);
  }
  if (status === 'closed') {
    const verified = /runtime verified at ([^\s;)]+)/.exec(row.status);
    const lastSeen = row.seen.match(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z/g) ?? [];
    const quietSince = verified ? Math.max(Date.parse(verified[1]), ...lastSeen.map(Date.parse)) : NaN;
    if (!Number.isFinite(quietSince) || Date.parse(now) - quietSince < 86400000) throw new Error('Closure requires runtime verification and 24 hours without recurrence');
  }
}
