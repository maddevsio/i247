import { escapeHtml } from './html.js';

/** Panels stay visible until enhancement succeeds; native buttons retain keyboard access. */
export function htmlTabs(parts: { title: string; content: string }[], id: 'view' | 'capacity' | 'projects' | `capacity-${number}` = 'view'): string {
  return `<div class="tabs" id="tabs-${id}"><div class="tab-list" role="tablist" aria-label="Snapshot sections" hidden>${parts.map((part, index) => `<button type="button" role="tab" id="${id}-tab-${index}" aria-controls="${id}-panel-${index}">${escapeHtml(part.title)}</button>`).join('')}</div>${parts.map((part, index) => `<section id="${id}-panel-${index}" aria-labelledby="${id}-tab-${index}"><h2>${escapeHtml(part.title)}</h2><div class="scroll">${part.content}</div></section>`).join('')}</div><script>
(() => {
const root = document.getElementById('tabs-${id}');
const tabs = [...root.querySelectorAll(':scope > .tab-list > [role="tab"]')];
const select = index => tabs.forEach((tab, i) => {
  tab.setAttribute('aria-selected', String(i === index));
  tab.tabIndex = i === index ? 0 : -1;
  const panel = document.getElementById(tab.getAttribute('aria-controls'));
  panel.setAttribute('role', 'tabpanel');
  panel.hidden = i !== index;
});
tabs.forEach((tab, i) => {
  tab.addEventListener('click', () => select(i));
  tab.addEventListener('keydown', event => {
    const keys = {ArrowRight: (i + 1) % tabs.length, ArrowLeft: (i + tabs.length - 1) % tabs.length, Home: 0, End: tabs.length - 1};
    if (!(event.key in keys)) return;
    event.preventDefault(); select(keys[event.key]); tabs[keys[event.key]].focus();
  });
});
select(0); root.querySelector('[role="tablist"]').hidden = false;
})();
</script>`;
}
