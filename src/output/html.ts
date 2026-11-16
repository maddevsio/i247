export const escapeHtml = (value: unknown): string => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');

export function htmlTable(headers: string[], rows: unknown[][]): string {
  return `<table><thead><tr>${headers.map(item => `<th>${escapeHtml(item)}</th>`).join('')}</tr></thead><tbody>${rows.map(row => `<tr>${row.map(value => `<td>${cell(value)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
}

export function htmlBars(rows: { label: string; value: number | null; detail: string; tone?: string }[]): string {
  return rows.map(row => `<div class="bar-row"><span>${escapeHtml(row.label)}</span><svg role="img" aria-label="${escapeHtml(row.detail)}" width="100%" height="18" viewBox="0 0 100 18" preserveAspectRatio="none"><rect width="100" height="18" fill="var(--secondary)"/><rect width="${row.value === null ? 0 : Math.max(0, Math.min(100, row.value))}" height="18" fill="var(--${row.tone ?? 'chart-1'})"/></svg><span>${escapeHtml(row.detail)}</span></div>`).join('');
}

class Markup {
  constructor(readonly value: string) {}
  toString() { return this.value; }
}

function cell(value: unknown): string {
  return value instanceof Markup ? value.value : escapeHtml(value);
}

export function htmlSha(sha: string | undefined, repository: string | undefined) {
  if (!sha) return new Markup('revision unknown');
  const short = escapeHtml(sha.slice(0, 7));
  return new Markup(repository && /^[\w.-]+\/[\w.-]+$/.test(repository) && /^[a-f0-9]+$/i.test(sha)
    ? `<a href="https://github.com/${repository}/commit/${sha}">${short}</a>` : short);
}
