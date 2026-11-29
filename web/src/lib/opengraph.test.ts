import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);

describe('the social preview image', () => {
  it('renders offline', async () => {
    const src = readFileSync(new URL('../app/opengraph-image.tsx', import.meta.url), 'utf8');
    const js = ts.transpileModule(src, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText
      .replace(/from "(next\/og|react\/jsx-runtime)"/g, (_, s: string) => `from "${pathToFileURL(require.resolve(s === 'next/og' ? 'next/og.js' : 'react/jsx-runtime')).href}"`);
    const dir = mkdtempSync(join(tmpdir(), 'og-'));
    const file = join(dir, 'opengraph-image.mjs');
    writeFileSync(file, js);
    const fetched: string[] = [], real = globalThis.fetch;
    globalThis.fetch = (async (u: string | URL | Request, o?: RequestInit) => {
      if (String(u).startsWith('data:')) return real(u, o);
      fetched.push(String(u));
      throw new Error('offline');
    }) as typeof fetch;
    try {
      const { default: image } = await import(/* @vite-ignore */ pathToFileURL(file).href);
      const png = Buffer.from(await (image() as Response).arrayBuffer());
      expect(png.subarray(1, 4).toString()).toBe('PNG');
    } finally {
      globalThis.fetch = real;
      rmSync(dir, { recursive: true, force: true });
    }
    expect(fetched).toEqual([]);
  });
});
