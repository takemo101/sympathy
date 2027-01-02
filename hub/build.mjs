// 画面のスクリプトを public/static/ にまとめる（wrangler の build から呼ぶ。生成物は Git に入れない）
import { mkdir, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { build } from 'esbuild';

const root = import.meta.dirname;
const outdir = join(root, 'public/static');

const { outputFiles } = await build({
  entryPoints: ['chat', 'ui', 'side', 'theme', 'artifact', 'view', 'viewer-modal', 'keep-scroll'].map((name) => join(root, `src/client/${name}.ts`)),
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
await Promise.all(
  outputFiles.map(async (file) => {
    const temporary = join(staging, `${basename(file.path)}.${process.pid}`);
    await writeFile(temporary, file.contents);
    await rename(temporary, file.path);
  }),
);
const built = new Set(outputFiles.map((file) => basename(file.path)));
const stale = (await readdir(outdir)).filter((name) => !built.has(name));
await Promise.all(stale.map((name) => rm(join(outdir, name), { force: true })));
