// ファイルと共有ファイル（F31）、ファイルを見る画面（F35）の値
import type { SharedFile, SharedVersion } from '../hub-types.ts';

/** 添付ファイルの 1 行 */
export interface ListedFile {
  readonly id: string;
  readonly name: string;
  readonly size: number;
  /** 送り主の呼び名。持ち主は `@owner` */
  readonly from: string;
  /** 自動で削除される時刻 */
  readonly expiresAt: number;
}

export interface SharedListing {
  readonly files: readonly SharedFile[];
  /** 版の一覧を開いている共有ファイル（`?history=`） */
  readonly history: { readonly name: string; readonly versions: readonly SharedVersion[] } | null;
}

export interface FilesData {
  readonly used: number;
  readonly files: readonly ListedFile[];
  /** ワークスペースで絞り込んだときだけ */
  readonly shared: SharedListing | null;
}

/** ファイルの見せ方。文字を読む種類だけが中身を持つ。`lossy` は、UTF-8 として読めない箇所があった */
export type FileContent =
  /** `too-large` は、中身を読む種類で上限より大きい */
  | { readonly kind: 'unsupported' | 'too-large' | 'image' | 'video' | 'audio' | 'pdf' }
  /** 中身は、隔離した枠の経路だけが配る */
  | { readonly kind: 'html'; readonly lossy: boolean }
  | { readonly kind: 'markdown'; readonly text: string; readonly lossy: boolean }
  | { readonly kind: 'text'; readonly language: string; readonly text: string; readonly lossy: boolean }
  | { readonly kind: 'table'; readonly rows: string[][]; readonly truncated: boolean; readonly lossy: boolean };

export interface FileViewData {
  readonly id: string;
  readonly name: string;
  readonly size: number;
  readonly content: FileContent;
}
