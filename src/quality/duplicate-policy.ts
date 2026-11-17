import { readFileSync, realpathSync, statSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';
import ts from 'typescript';
import { z } from 'zod';

const location = z.object({ line: z.number().int().positive(), column: z.number().int().nonnegative(), position: z.number().int().nonnegative() });
const range = z.object({ name: z.string().min(1), startLoc: location, endLoc: location });
const report = z.object({ duplicates: z.array(z.object({ firstFile: range, secondFile: range, lines: z.number().int().nonnegative() })) });
type Range = z.infer<typeof range>;

function scannedFile(root: string, paths: string[], name: string): string | null {
  const candidates = new Set<string>();
  for (const entry of paths) {
    const base = resolve(root, entry);
    for (const candidate of [resolve(root, name), resolve(base, name)]) {
      try {
        const path = realpathSync(candidate);
        const owned = statSync(base).isDirectory() ? relative(realpathSync(base), path) : path === realpathSync(base) ? '' : '..';
        if (!isAbsolute(owned) && owned !== '..' && !owned.startsWith('../') && statSync(path).isFile()) candidates.add(path);
      } catch { /* Missing and inaccessible paths cannot establish an import-only range. */ }
    }
  }
  return candidates.size === 1 ? [...candidates][0] : null;
}

function offset(text: string, point: z.infer<typeof location>): number {
  const lines = text.split('\n');
  if (point.line > lines.length || point.column > lines[point.line - 1].length) return -1;
  const prefix = lines.slice(0, point.line - 1).join('\n');
  const position = prefix.length + (point.line > 1 ? 1 : 0) + point.column;
  return position === point.position ? position : -1;
}

function importOnly(text: string, match: Range): boolean {
  const start = offset(text, match.startLoc);
  const end = offset(text, match.endLoc);
  if (start < 0 || end <= start || end > text.length) return false;
  const parsed = ts.transpileModule(text, { fileName: 'source.ts', reportDiagnostics: true, compilerOptions: { target: ts.ScriptTarget.Latest, module: ts.ModuleKind.ESNext } });
  if (parsed.diagnostics?.length) return false;
  const file = ts.createSourceFile('source.ts', text, ts.ScriptTarget.Latest, true);
  const imports = file.statements.filter(ts.isImportDeclaration);
  const scanner = ts.createScanner(ts.ScriptTarget.Latest, true, ts.LanguageVariant.Standard, text);
  let tokens = 0;
  for (let token = scanner.scan(); token !== ts.SyntaxKind.EndOfFileToken; token = scanner.scan()) {
    const from = scanner.getTokenPos();
    const to = scanner.getTextPos();
    if (to <= start || from >= end) continue;
    if (!imports.some(node => from >= node.getStart(file) && to <= node.end)) return false;
    tokens++;
  }
  return tokens > 0;
}

/** Unknown paths, syntax or coordinates retain the raw finding as blocking. */
export function classifyDuplicates(raw: unknown, root = process.cwd()) {
  const parsed = report.parse(raw);
  const paths = z.array(z.string()).parse(JSON.parse(readFileSync(resolve(root, '.jscpd.json'), 'utf8')).path);
  const sources = new Map<string, string>();
  const isImport = (match: Range) => {
    try {
      const path = scannedFile(root, paths, match.name);
      if (!path) return false;
      if (!sources.has(path)) sources.set(path, readFileSync(path, 'utf8'));
      return importOnly(sources.get(path)!, match);
    } catch { return false; }
  };
  const findings = parsed.duplicates.map((finding, index) => ({ index, lines: finding.lines,
    classification: isImport(finding.firstFile) && isImport(finding.secondFile) ? 'static-imports' : 'blocking' }));
  const blocking = findings.filter(item => item.classification === 'blocking');
  return { raw: findings.length, ignored: findings.length - blocking.length, blocking: blocking.length,
    statistics: { total: { clones: blocking.length, duplicatedLines: blocking.reduce((sum, item) => sum + item.lines, 0) } }, findings };
}
