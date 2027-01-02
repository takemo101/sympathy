// 共有ファイル（F31）の境界の検査：エージェントの道具・CLI・手元の MCP が同じ形にする。

import { type FileRef, isFileName } from '../../shared/protocol.ts';
import { field, textField } from './json.ts';

/** 版は別に持つ：添付と同じ `FileRef` のまま渡せる（版を必須にした型にすると、コンパイル後は写しになる） */
export interface SharedRef {
  readonly file: FileRef;
  readonly version: number;
}

/** 指定された名前。そのまま保存先のファイル名になる */
export function sharedName(name: string): string {
  if (!isFileName(name)) throw new Error(`共有ファイルの名前にできません：${name}`);
  return name;
}

/** ハブの「最新の版」の応えを、取り寄せる形にする。名前は保存先のファイル名になるので、ここで確かめる */
export function sharedRef(answer: unknown): SharedRef {
  const file = field(answer, 'file');
  const id = textField(file, 'id');
  const name = textField(file, 'name');
  const size = field(file, 'size');
  const version = field(answer, 'version');
  if (id === '' || !isFileName(name) || typeof size !== 'number' || typeof version !== 'number')
    throw new Error('ハブの応えの形が違います');
  return { file: { id, name, size, type: textField(file, 'type') }, version };
}

/** 保存の元にした版。省くと新しく作る */
export function baseOf(value: unknown): number | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0)
    throw new Error('base は、元にした版の番号（1 以上の整数）にしてください');
  return value;
}

/** 保存する中身の指定：ファイルのパスか、本文の、どちらか一方 */
export function sourceOf(args: unknown): { path: string; content: null } | { path: null; content: string } {
  const path = textField(args, 'path');
  const content = field(args, 'content');
  if (typeof content === 'string' && path === '') return { path: null, content };
  if ((content === undefined || content === null) && path !== '') return { path, content: null };
  throw new Error('path か content の、どちらか一方を渡してください');
}
