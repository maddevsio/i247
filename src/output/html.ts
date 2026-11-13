import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const escapeHtml = (value: unknown): string => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');

export function htmlTable(headers: string[], rows: unknown[][]): string {
  return `<table><thead><tr>${headers.map(item => `<th>${escapeHtml(item)}</th>`).join('')}</tr></thead><tbody>${rows.map(row => `<tr>${row.map(value => `<td>${escapeHtml(value)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
}

export function htmlBars(rows: { label: string; value: number | null; detail: string }[]): string {
  return rows.map(row => `<div class="bar-row"><span>${escapeHtml(row.label)}</span><svg role="img" aria-label="${escapeHtml(row.detail)}" width="100%" height="18" viewBox="0 0 100 18" preserveAspectRatio="none"><rect width="100" height="18" fill="var(--secondary)"/><rect width="${row.value === null ? 0 : Math.max(0, Math.min(100, row.value))}" height="18" fill="var(--chart-1)"/></svg><span>${escapeHtml(row.detail)}</span></div>`).join('');
}

/** Escaped facts retain unknowns and extension fields without adding executable markup. */
export function htmlFacts(value: unknown): string {
  return `<details><summary>Snapshot facts</summary><pre>${escapeHtml(JSON.stringify(value, null, 2))}</pre></details>`;
}

export function htmlDocument(content: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Factory observations</title><style>
body{margin:0;font-family:var(--font-sans);color:var(--muted-foreground)}
section{margin:0 0 24px}h2{font-size:16px;font-weight:600;margin:12px 0}p{margin:8px 0}
table{width:100%;border-collapse:collapse;font-size:13px}th,td{text-align:left;padding:6px 0;border-bottom:1px solid var(--border);overflow-wrap:anywhere}th:first-child:nth-last-child(3),td:first-child:nth-last-child(3){width:32%}th:nth-child(2):nth-last-child(2),td:nth-child(2):nth-last-child(2){width:22%}
.bar-row{display:grid;grid-template-columns:minmax(90px,1fr) minmax(60px,2fr) minmax(100px,2fr);gap:12px;align-items:center;margin:8px 0;font-size:13px}
pre{font-family:var(--font-mono);white-space:pre-wrap;overflow-wrap:anywhere;font-size:12px}svg{display:block;height:18px}
</style></head><body>${content}</body></html>\n`;
}

export function writeHtml(document: string): string {
  const path = join(mkdtempSync(join(tmpdir(), 'i247-html-')), 'view.html');
  writeFileSync(path, document, { encoding: 'utf8', mode: 0o600 });
  return path + '\n';
}
