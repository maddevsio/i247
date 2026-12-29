import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
type XmlNode = {
  type: string;
  name: string;
  attributes: Record<string, string>;
  children: XmlNode[];
  publicId?: string | null;
  systemId?: string | null;
  internalSubset?: string | null;
};

function git(...args: string[]): string {
  return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

function parseCoverage(xml: string): XmlNode {
  const { parseXml } = createRequire(import.meta.url)('@rgrove/parse-xml');
  // The parser never loads external DTDs or resolves custom entities.
  const document: { children: XmlNode[]; root: XmlNode | null } = parseXml(xml, {
    preserveDocumentType: true,
    rejectAttributeListDeclarations: true,
  });
  const doctype = document.children.find(node => node.type === 'doctype');
  if (doctype && (doctype.name !== 'coverage' || doctype.publicId !== null ||
    doctype.internalSubset !== null || doctype.systemId !== 'http://cobertura.sourceforge.net/xml/coverage-04.dtd')) {
    throw new Error('unsupported declaration');
  }

  const root = document.root;
  if (root?.name !== 'coverage') throw new Error('invalid root');
  return root;
}

function verifyXml(xml: string, lines: { total: number; covered: number }): void {
  const root = parseCoverage(xml);
  const { 'lines-valid': total, 'lines-covered': covered } = root.attributes;
  if (!/^\d+$/.test(total) || !/^\d+$/.test(covered) || Number(total) !== lines.total || Number(covered) !== lines.covered) {
    throw new Error('invalid coverage totals');
  }

  const classes = ['packages', 'package', 'classes', 'class'].reduce(
    (parents, name) => parents.flatMap(parent => parent.children.filter(child => child.type === 'element' && child.name === name)),
    [root],
  );
  const tracked = new Set(git('ls-tree', '-r', '--name-only', '-z', 'HEAD').split('\0').filter(Boolean));
  const files = new Set<string>();
  for (const entry of classes) {
    const source = entry.attributes.filename;
    if (!tracked.has(source) || files.has(source)) throw new Error('invalid source path');
    files.add(source);
  }
  if (files.size === 0) throw new Error('missing source paths');
}

function verify(directory: string, run: string, attempt: string): void {
  const evidence = JSON.parse(readFileSync(join(directory, 'source.json'), 'utf8'));
  const tree = git('rev-parse', 'HEAD^{tree}').trim();
  if (Object.keys(evidence).length !== 3 || evidence.run !== run ||
    evidence.attempt !== attempt || evidence.tree !== tree) {
    throw new Error('invalid source identity');
  }
  const result = JSON.parse(readFileSync(join(directory, 'coverage-summary.json'), 'utf8'));
  verifyXml(readFileSync(join(directory, 'cobertura-coverage.xml'), 'utf8'), result.total.lines);
}

try {
  const [, , directory, run, attempt] = process.argv;
  verify(directory, run, attempt);
  appendFileSync(process.env.GITHUB_OUTPUT!, 'verified=true\n');
} catch (error) {
  const missing = (error as NodeJS.ErrnoException).code === 'ENOENT';
  process.stderr.write(missing ? 'Coverage missing report evidence.\n' : 'Coverage mismatched or invalid report evidence.\n');
  process.exitCode = 1;
}
