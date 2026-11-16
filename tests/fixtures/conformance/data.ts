import { readFileSync, readdirSync } from 'node:fs';
import { basename } from 'node:path';
import type { Scenario } from './runner.js';


export function readScenarios(): Scenario[] {
  const fixtures: Record<string, unknown> = Object.fromEntries(readdirSync('tests/fixtures/conformance/fixtures', { recursive: true, encoding: 'utf8' }).filter(name => name.endsWith('.json')).sort()
    .map(name => [basename(name, '.json'), JSON.parse(readFileSync(`tests/fixtures/conformance/fixtures/${name}`, 'utf8'))]));
  const expanded = new Map<string, unknown>();
  const expand = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(expand);
    if (!value || typeof value !== 'object') return value;
    const object = value as Record<string, unknown>;
    if (typeof object.$fixture === 'string') {
      if (!Object.hasOwn(fixtures, object.$fixture)) throw new Error(`Missing conformance fixture: ${object.$fixture}`);
      if (!expanded.has(object.$fixture)) expanded.set(object.$fixture, expand(fixtures[object.$fixture]));
      return expanded.get(object.$fixture);
    }
    return Object.fromEntries(Object.entries(object).map(([key, entry]) => [key, expand(entry)]));
  };
  return readdirSync('tests/fixtures/conformance/scenarios', { recursive: true, encoding: 'utf8' }).filter(name => name.endsWith('.json')).sort()
    .flatMap(name => expand([JSON.parse(readFileSync(`tests/fixtures/conformance/scenarios/${name}`, 'utf8'))]) as Scenario[])
    .map(scenario => ({ ...scenario, transport: scenario.transport.map(step => ({ ...step,
      args: step.args[0] === 'api' && step.headers !== false && !step.args.includes('--include') ? [...step.args, '--include'] : step.args,
    })) }));
}
