import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

function collectTsFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectTsFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.ts')) {
      results.push(full);
    }
  }
  return results;
}

function extractImportSpecifiers(source: string): string[] {
  const specifiers: string[] = [];
  const staticRe = /^\s*import\s+(?:type\s+)?(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/gm;
  const exportRe = /^\s*export\s+(?:type\s+)?(?:\*|\{[^}]*\})\s+from\s+['"]([^'"]+)['"]/gm;
  const dynamicRe = /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g;

  for (const re of [staticRe, exportRe, dynamicRe]) {
    let match: RegExpExecArray | null;
    while ((match = re.exec(source)) !== null) {
      specifiers.push(match[1]);
    }
  }
  return specifiers;
}

describe('Clean Architecture Dependency Rule', () => {
  const root = process.cwd();

  it('ensures src/domain/*.ts has zero imports outside src/domain', () => {
    const domainDir = path.join(root, 'src', 'domain');
    const files = collectTsFiles(domainDir);
    expect(files.length).toBeGreaterThan(0);

    for (const file of files) {
      const content = readFileSync(file, 'utf8');
      const specifiers = extractImportSpecifiers(content);
      for (const spec of specifiers) {
        expect(
          spec.startsWith('./'),
          `${path.relative(root, file)} imports forbidden specifier "${spec}"`
        ).toBe(true);
      }
    }
  });

  it('ensures src/application/**/*.ts imports only src/domain and src/application (zero framework/DB/node imports)', () => {
    const appDir = path.join(root, 'src', 'application');
    const files = collectTsFiles(appDir);
    expect(files.length).toBeGreaterThan(0);

    const forbiddenPrefixes = [
      'fastify',
      '@fastify/',
      'pg',
      'drizzle-orm',
      'zod',
      'yaml',
      'node:'
    ];

    for (const file of files) {
      const content = readFileSync(file, 'utf8');
      const specifiers = extractImportSpecifiers(content);
      for (const spec of specifiers) {
        for (const forbidden of forbiddenPrefixes) {
          expect(
            spec === forbidden || spec.startsWith(forbidden),
            `${path.relative(root, file)} imports forbidden dependency "${spec}"`
          ).toBe(false);
        }
        expect(
          spec.includes('infrastructure/') || spec.includes('interfaces/'),
          `${path.relative(root, file)} leaks outer layer "${spec}"`
        ).toBe(false);

        if (spec.startsWith('.')) {
          const resolved = path.resolve(path.dirname(file), spec.replace(/\.js$/, '.ts'));
          const allowedDomain = resolved.startsWith(path.join(root, 'src', 'domain') + path.sep);
          const allowedApp = resolved.startsWith(path.join(root, 'src', 'application') + path.sep);
          expect(
            allowedDomain || allowedApp,
            `${path.relative(root, file)} resolves relative import outside domain/application: "${spec}"`
          ).toBe(true);
        }
      }
    }
  });
});
