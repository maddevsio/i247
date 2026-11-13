import type { CheckBrief } from './check-result.ts';

export function checkMarkdown(brief: CheckBrief) {
  const escape = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('|', '&#124;').replaceAll('`', '&#96;').replaceAll('\n', '<br>');
  const icon = { success: '✅', failure: '❌', unknown: '❔', pending: '⏳' }[brief.status];
  const rows = brief.stages.map(stage => `| ${escape(stage.name)} | ${{ passed: '✅ passed', failed: '❌ failed', skipped: '⏭ skipped', unknown: '❔ unknown' }[stage.status]}${stage.status === 'skipped' && stage.diagnostic ? `: ${escape(stage.diagnostic)}` : ''} | ${stage.duration_ms === null ? '—' : `${stage.duration_ms} ms`} | ${escape(Object.entries(stage.metrics).map(([key, value]) => `${key}: ${value}`).join('; ') || '—')} |`);
  return [`## ${icon} ${brief.status}: ${escape(brief.identity)}`, '',
    `Candidate: \`${brief.sha}\` · run ${escape(brief.run)} · attempt ${escape(brief.attempt)}`, '',
    ...(brief.failed_stage === null ? [] : [`Failed stage: ${escape(brief.failed_stage)}.`, '', markdownCodeBlock(brief.diagnostic), '']),
    '| Stage | Outcome | Duration | Observed results |', '| --- | --- | --- | --- |', ...rows, '',
    `Next: ${escape(brief.next)}`, '', ...brief.links.map(link => `[Evidence](${link})`), ''].join('\n');
}


/** Preserve tool output inside a fence that its contents cannot close. */
export function markdownCodeBlock(text: string): string {
  const fence = '`'.repeat(Math.max(3, ...Array.from(text.matchAll(/`+/g), match => match[0].length + 1)));
  return [fence, text, fence].join('\n');
}
