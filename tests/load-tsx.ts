import fs from 'node:fs';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

/**
 * Lets a test load the site's own components, pages and proxy, which Node can't
 * alone. Import this first, then load them with `await import()`.
 */

const root = path.resolve(import.meta.dirname, '..');

/** The project file an import names (`@/lib/x`, `./X`), as a URL. */
function projectFile(specifier: string, parent = ''): string | undefined {
  let base: string;
  if (specifier.startsWith('@/')) base = path.join(root, specifier.slice(2));
  else if (specifier.startsWith('.') && !parent.includes('/node_modules/')) {
    base = fileURLToPath(new URL(specifier, parent));
  } else return undefined;
  const file = ['', '.ts', '.tsx']
    .map((ext) => base + ext)
    .find((f) => fs.statSync(f, { throwIfNoEntry: false })?.isFile());
  return file && pathToFileURL(file).href;
}

// What Next's bundler or a live request would supply.
const STUBS: Record<string, string> = {
  'server-only': '',
  'next/headers': 'export const headers = async () => new Headers();',
  // Node hands over the whole CommonJS module as its default export.
  'next/image': `
    import image from '${import.meta.resolve('next/image.js')}';
    export default image.default;
    export const { getImageProps } = image;`,
};

registerHooks({
  resolve(specifier, context, next) {
    if (specifier in STUBS) {
      return { url: `stub:${specifier}`, shortCircuit: true };
    }
    const url = projectFile(specifier, context.parentURL);
    if (url) return { url, shortCircuit: true };
    // `next` has no `exports` map, which import (unlike require) needs.
    if (/^next\/[\w-]+$/.test(specifier)) {
      return next(`${specifier}.js`, context);
    }
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url.startsWith('stub:')) {
      const source = STUBS[url.slice('stub:'.length)] ?? '';
      return { format: 'module', source, shortCircuit: true };
    }
    if (url.endsWith('.css')) {
      return {
        format: 'module',
        source: 'export default {};',
        shortCircuit: true,
      };
    }
    if (!url.endsWith('.tsx')) return next(url, context);
    const { outputText } = ts.transpileModule(
      fs.readFileSync(fileURLToPath(url), 'utf8'),
      {
        compilerOptions: {
          jsx: ts.JsxEmit.ReactJSX,
          module: ts.ModuleKind.ESNext,
          target: ts.ScriptTarget.ES2023,
        },
      },
    );
    return { format: 'module', source: outputText, shortCircuit: true };
  },
});
