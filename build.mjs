/**
 * Сборка @hintdata/js:
 *  • npm: dist/index.js (ESM), dist/index.cjs (CJS) и типы (tsc)
 *  • dist/widget.js (IIFE со встроенным CSS) для тега <script>
 *   node build.mjs            # prod
 *   node build.mjs --dev      # widget.js без минификации
 */
import { build, transform } from 'esbuild';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

const dev = process.argv.includes('--dev');

// Очистка dist перед сборкой.
rmSync('dist', { recursive: true, force: true });
// Типы для CJS отдельно: рядом с "type": "module" TypeScript (node16) счёл бы их ESM.
mkdirSync('dist/cjs', { recursive: true });
writeFileSync('dist/cjs/package.json', '{ "type": "commonjs" }\n');

/** .css импорт → минифицированная строка. */
const inlineMinCss = {
  name: 'inline-min-css',
  setup(b) {
    b.onLoad({ filter: /\.css$/ }, async (args) => {
      const raw = readFileSync(args.path, 'utf8');
      const { code } = await transform(raw, { loader: 'css', minify: true });
      return { contents: `export default ${JSON.stringify(code)}`, loader: 'js' };
    });
  },
};

// charset utf8: кириллица остаётся как есть.
const common = { bundle: true, target: 'es2018', charset: 'utf8', logLevel: 'info' };

// npm-артефакт (ESM и CJS) со встроенными стилями, без минификации.
const npmOpts = { ...common, entryPoints: ['src/index.ts'], sourcemap: true, plugins: [inlineMinCss] };
await build({ ...npmOpts, format: 'esm', outfile: 'dist/index.js' });
await build({ ...npmOpts, format: 'cjs', outfile: 'dist/index.cjs' });

// widget.js: standalone IIFE для <script>
await build({
  ...common,
  entryPoints: ['src/standalone.ts'],
  format: 'iife',
  minify: !dev,
  outfile: 'dist/widget.js',
  plugins: [inlineMinCss],
});

console.log(dev ? 'built (dev widget)' : 'built: npm (index.js/cjs) + dist/widget.js');
