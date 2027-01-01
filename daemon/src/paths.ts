// フォルダの内外の判定。

import { isAbsolute, relative, sep } from 'node:path';

/** `path` が `dir` そのものか、その中にあるか。どちらも実パスか、`resolve` したもの */
export function isWithin(dir: string, path: string): boolean {
  const rel = relative(dir, path);
  return !(rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel));
}
