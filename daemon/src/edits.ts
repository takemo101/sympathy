// アーティファクトの部分の書き換え（F25）：`old` を `new` に、順に置き換える。エージェントと利用者の道具で同じ
import { field } from './json.ts';

const EDITS_MAX = 50;

/** どれか 1 つでも当てはまらなければ、何も変えずに理由を投げる */
export function applyEdits(html: string, edits: unknown): string {
  if (!Array.isArray(edits) || edits.length === 0 || edits.length > EDITS_MAX) {
    throw new Error(`edits は {old, new} を 1〜${String(EDITS_MAX)} 件の並びにしてください`);
  }
  let text = html;
  for (const [i, edit] of (edits as readonly unknown[]).entries()) {
    const old = field(edit, 'old');
    const next = field(edit, 'new');
    if (typeof old !== 'string' || old === '' || typeof next !== 'string') {
      throw new Error(`${String(i + 1)} 件目：old（空でない文字）と new（文字）が要ります`);
    }
    const at = text.indexOf(old);
    if (at < 0 || text.indexOf(old, at + 1) >= 0) {
      throw new Error(`${String(i + 1)} 件目：old は、HTML の中にちょうど 1 回だけある文字にしてください`);
    }
    text = text.slice(0, at) + next + text.slice(at + old.length);
  }
  return text;
}
