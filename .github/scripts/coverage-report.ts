import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const env = process.env;
const metrics = ['statements', 'branches', 'functions', 'lines'] as const;
const site = join(env.RUNNER_TEMP!, 'coverage-site');
const repository = `${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}`;
const source = /^[1-9]\d*$/.test(env.SOURCE_RUN ?? '') && /^[1-9]\d*$/.test(env.SOURCE_ATTEMPT ?? '')
  ? `${repository}/actions/runs/${env.SOURCE_RUN}/attempts/${env.SOURCE_ATTEMPT}`
  : undefined;

function readMetrics(): (number | null)[] {
  try {
    const result = JSON.parse(readFileSync(join(env.RUNNER_TEMP!, 'coverage-source', 'ci-result.json'), 'utf8'));
    const stages = result.stages.filter((stage: { name: string }) => stage.name === 'tests');
    if (source && result.run === env.SOURCE_RUN && result.attempt === env.SOURCE_ATTEMPT && stages.length === 1) {
      return metrics.map(name => {
        const value = stages[0].metrics?.[name];
        return typeof value === 'number' && value >= 0 && value <= 100 ? value : null;
      });
    }
  } catch {
    // A missing or unreadable artifact has no usable metrics.
  }
  return metrics.map(() => null);
}

function inspectAnnotations(): void {
  const pages: unknown[] = readFileSync(0, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  if (!pages.every(Array.isArray)) throw new Error('Invalid annotation response');
  const skipped = pages.flat().map((annotation: unknown) => {
    if (typeof annotation !== 'object' || annotation === null ||
      !('message' in annotation) || typeof annotation.message !== 'string') {
      throw new Error('Invalid annotation response');
    }
    return annotation.message;
  }).some(message => message.startsWith('Skipped coverage processing'));
  process.stdout.write(String(skipped));
}

function metricRows(values: (number | null)[]): string[] {
  return metrics.map((name, i) => `| ${name[0].toUpperCase()}${name.slice(1)} | ${values[i] === null ? 'unavailable' : `${values[i]}%`} |`);
}

function badge(label: string): string {
  const color = label === '100%' ? '#237a39' : label === 'unavailable' ? '#555' : '#9e381c';
  const width = 72 + 7 * label.length;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="20" role="img" aria-label="Coverage: ${label}">
  <title>Coverage: ${label}</title>
  <defs>
    <clipPath id="round"><rect width="${width}" height="20" rx="3"/></clipPath>
    <linearGradient id="shade" x2="0" y2="100%">
      <stop stop-color="#fff" stop-opacity=".1"/>
      <stop offset="1" stop-color="#000" stop-opacity=".1"/>
    </linearGradient>
  </defs>
  <g clip-path="url(#round)">
    <rect width="62" height="20" fill="#444d56"/>
    <rect x="62" width="${width - 62}" height="20" fill="${color}"/>
    <rect width="${width}" height="20" fill="url(#shade)"/>
  </g>
  <g fill="#fff" font-family="DejaVu Sans,Verdana,Geneva,sans-serif" font-size="11" text-anchor="middle">
    <text x="31" y="14">Coverage</text>
    <text x="${Math.floor((62 + width) / 2)}" y="14">${label}</text>
  </g>
</svg>
`;
}

function summarize(): void {
  const values = JSON.parse(env.COVERAGE_METRICS || '[null,null,null,null]');
  const github = env.GITHUB_COVERAGE_STATUS || 'Processing unconfirmed';
  const reason = env.GITHUB_COVERAGE_REASON ? ` · ${env.GITHUB_COVERAGE_REASON}` : '';
  const fallback = env.PUBLIC_OUTCOME === 'failure' ? 'Failed · publication failed' : 'Skipped · report generation unavailable';
  appendFileSync(env.GITHUB_STEP_SUMMARY!, [
    '## Coverage', '', `Main revision: \`${env.GITHUB_SHA}\``, '',
    `Source: ${source ? `[Check ${env.SOURCE_RUN} · attempt ${env.SOURCE_ATTEMPT}](${source})` : 'unavailable'}`, '',
    `[Public coverage report](${repository}/blob/coverage-report/README.md)`, '',
    '| Metric | Coverage |', '| --- | ---: |', ...metricRows(values), '',
    `GitHub coverage: ${github}${reason}`, '', `Public report: ${env.PUBLIC_REPORT_STATUS || fallback}`, '',
    `README badge: ${env.PUBLIC_BADGE_STATUS || fallback}`, '',
  ].join('\n'));
}

const mode = process.argv[2];
if (mode === 'metrics') {
  const values = readMetrics();
  mkdirSync(site, { recursive: true });
  writeFileSync(join(site, 'metrics.json'), JSON.stringify(values));
  appendFileSync(env.GITHUB_OUTPUT!, `metrics=${JSON.stringify(values)}\n`);
} else if (mode === 'annotations') {
  inspectAnnotations();
} else if (mode === 'summary') {
  summarize();
} else {
  const values: (number | null)[] = JSON.parse(readFileSync(join(site, 'metrics.json'), 'utf8'));
  const label = values.every(value => value !== null) ? `${Math.min(...values)}%` : 'unavailable';
  if (mode === 'badge') {
    writeFileSync(join(site, 'coverage.svg'), badge(label));
  } else if (mode === 'report') {
    writeFileSync(join(site, 'README.md'), [
      '# Coverage', '', `**${label}**`, '',
      'The badge shows the minimum of statement, branch, function and line coverage. All four metrics are required.', '',
      '| Metric | Coverage |', '| --- | ---: |', ...metricRows(values), '',
      `Main revision: \`${env.GITHUB_SHA}\``, '',
      `Source: ${source ? `[Check report](${source})` : 'unavailable'}`, '',
    ].join('\n'));
  } else {
    throw new Error('Unknown coverage report command');
  }
}
