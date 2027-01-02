// 画面のスクリプトを public/static/ にまとめる（wrangler の build から呼ぶ。生成物は Git に入れない）
import { execFile } from 'node:child_process';
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { basename, dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { build } from 'esbuild';

const root = import.meta.dirname;
const outdir = join(root, 'public/static');

const { outputFiles } = await build({
  entryPoints: [join(root, 'src/app/main.tsx'), join(root, 'src/app/theme.ts')],
  entryNames: '[name]',
  jsx: 'automatic',
  outdir,
  bundle: true,
  format: 'esm',
  splitting: true,
  chunkNames: 'chunk-[hash]',
  minify: true,
  target: 'es2022',
  write: false,
  logLevel: 'warning',
});

// 並行して走るテストや `wrangler dev` が書きかけを読まないように、公開フォルダの外で書いてから置き換える
const staging = join(root, '.wrangler/build');
await mkdir(outdir, { recursive: true });
await mkdir(staging, { recursive: true });

// CSS は Tailwind の CLI で作る（使っているクラスだけが入る）
const cli = createRequire(import.meta.url).resolve('@tailwindcss/cli/package.json');
const css = join(staging, `app.css.${process.pid}.tmp`);
await promisify(execFile)(process.execPath, [join(dirname(cli), 'dist/index.mjs'), '-i', join(root, 'src/app/styles.css'), '-o', css, '--minify'], { cwd: root });
const files = [...outputFiles, { path: join(outdir, 'app.css'), contents: await readFile(css) }];
await rm(css);

await Promise.all(
  files.map(async (file) => {
    const temporary = join(staging, `${basename(file.path)}.${process.pid}`);
    await writeFile(temporary, file.contents);
    await rename(temporary, file.path);
  }),
);
const built = new Set(files.map((file) => basename(file.path)));
const stale = (await readdir(outdir)).filter((name) => !built.has(name));
await Promise.all(stale.map((name) => rm(join(outdir, name), { force: true })));
