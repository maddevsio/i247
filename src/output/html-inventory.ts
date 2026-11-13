import type rows from '../github/github-inventory.json';
import { htmlBars, htmlTable } from './html.js';

export function inventoryHtml(inventory: typeof rows): string {
  const maximum = Math.max(1, ...inventory.map(row => row.REST + row.GraphQL));
  const bars = inventory.flatMap(row => [
    { label: `${row.verb} REST`, value: row.REST / maximum * 100, detail: `${row.REST} requests · ${row.scenario}` },
    { label: `${row.verb} GraphQL`, value: row.GraphQL / maximum * 100, detail: `${row.GraphQL} requests · ${row.scenario}` },
  ]);
  return `<section><h2>Requests per verb and transport</h2>${htmlBars(bars)}${htmlTable(['Verb', 'REST', 'GraphQL', 'Scenario'], inventory.map(row => [row.verb, row.REST, row.GraphQL, row.scenario]))}<p>Fixture scenarios; pagination and retries may add requests.</p></section>`;
}
