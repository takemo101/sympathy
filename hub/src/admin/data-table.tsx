// 管理画面の表。どの画面も、この 1 つの箱と見出しで出す。
// 狭い画面では行を縦に並べるので、`td` に見出しと同じ `data-label` を付ける
import type { Child, PropsWithChildren } from 'hono/jsx';
import { Icon } from './icons.tsx';

/** 見出しの文。`操作` の列は、見出しを見せずに読み上げだけにする */
export const DataTable = ({ heads, children }: PropsWithChildren<{ heads: readonly (string | false)[] }>) => (
  <div class="panel">
    <table>
      <thead>
        <tr>
          {heads.map((head) => (head === false ? null : head === '操作' ? <th aria-label={head} /> : <th>{head}</th>))}
        </tr>
      </thead>
      <tbody>{children}</tbody>
    </table>
  </div>
);

/** 行の削除のボタン。確認のモーダル（`target`）を開く */
export const RemoveButton = ({ target, name }: { target: string; name: string }) => (
  <button
    type="button"
    class="ghost sm square remove"
    popovertarget={target}
    aria-label={`${name} を削除`}
    title="削除…"
  >
    <Icon name="trash" />
  </button>
);

/** 行がないときの案内。表と同じ箱に出す */
export const NoRows = ({ children }: { children: Child }) => (
  <div class="panel">
    <p>{children}</p>
  </div>
);
