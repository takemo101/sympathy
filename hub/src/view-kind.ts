// ファイルを画面（ビューア）でどう見せるか。サーバーの画面だけが、名前の拡張子から決める
import { fileType, previewKind } from './files.ts';

/** 中身を読んで画面に組む種類の上限。超えるものは保存だけにする */
export const VIEW_LIMIT = 1024 * 1024;

export type ViewKind =
  | { readonly kind: 'image' | 'video' | 'audio' | 'svg' | 'pdf' | 'markdown' | 'html' }
  /** `language` は、色分けの言語の名前（知らない名前なら、色を付けない） */
  | { readonly kind: 'text'; readonly language: string }
  | { readonly kind: 'table'; readonly delimiter: ',' | '\t' };

const CODE =
  'txt log json jsonl js mjs cjs jsx ts mts cts tsx css diff patch go py rs sql swift xml yaml yml toml ini conf sh bash zsh c h cpp hpp java kt rb php lua';

const BY_EXTENSION = new Map<string, ViewKind>([
  ...CODE.split(' ').map((ext): [string, ViewKind] => [
    ext,
    { kind: 'text', language: ext === 'jsonl' ? 'json' : ext },
  ]),
  ['svg', { kind: 'svg' }],
  ['pdf', { kind: 'pdf' }],
  ['md', { kind: 'markdown' }],
  ['markdown', { kind: 'markdown' }],
  ['html', { kind: 'html' }],
  ['htm', { kind: 'html' }],
  ['csv', { kind: 'table', delimiter: ',' }],
  ['tsv', { kind: 'table', delimiter: '\t' }],
]);

/** 見せられない種類は null */
export function viewKind(name: string): ViewKind | null {
  const media = previewKind(fileType(name));
  if (media !== null) return { kind: media };
  const dot = name.lastIndexOf('.');
  return (dot < 0 ? undefined : BY_EXTENSION.get(name.slice(dot + 1).toLowerCase())) ?? null;
}

/** 中身をハブが読んで組む種類（大きさの上限がかかる） */
export const readsContent = (view: ViewKind): boolean =>
  view.kind === 'markdown' || view.kind === 'text' || view.kind === 'table' || view.kind === 'html';

/** 一覧や札から、ビューアを開くか（開かないものは、これまで通り保存する） */
export function opensViewer(file: { readonly name: string; readonly size: number }): boolean {
  const view = viewKind(file.name);
  return view !== null && (!readsContent(view) || file.size <= VIEW_LIMIT);
}
