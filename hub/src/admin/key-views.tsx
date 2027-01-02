import type { AdminKey } from '../admin-keys.ts';
import { DataTable, NoRows } from './data-table.tsx';
import { Icon } from './icons.tsx';
import { Page, type Shell } from './layout.tsx';
import { Modal } from './modal.tsx';
import { Short } from './view-common.tsx';

/** コピーした鍵を、画面にも履歴にも残さずに `command` の標準入力へ渡す。Linux はクリップボードの道具が決まっていない */
const PasteCommand = ({ command }: { command: string }) => (
  <>
    <p>macOS：</p>
    <pre data-copy>{`pbpaste | ${command} && pbcopy </dev/null`}</pre>
    <p>Linux：実行してから、鍵をコピーし直して貼り付け、Enter を押します（画面には出ません）。</p>
    <pre data-copy>{`(read -rs KEY && echo "$KEY" | ${command})`}</pre>
  </>
);

/** 管理者の鍵（F24）。持つ端末の CLI は、この画面と同じ操作ができる */
export const AdminKeys = ({ keys }: { keys: readonly AdminKey[] }) => (
  <section>
    <div class="section-head">
      <h2>
        管理者の鍵<span class="count">{keys.length}</span>
      </h2>
      <a class="button sm quiet" href="/admin/admin-keys">
        <Icon name="plus" />
        鍵を発行
      </a>
    </div>
    {keys.length === 0 ? (
      <NoRows>CLI で管理するときに発行します。</NoRows>
    ) : (
      <DataTable heads={['名前', '発行', '最後に使った', '操作']}>
        {keys.map((key) => (
          <tr>
            <td data-label="名前">{key.name}</td>
            <td data-label="発行">
              <Short at={key.createdAt} />
            </td>
            <td data-label="最後に使った">
              {key.usedAt === null ? <span class="muted">まだ使っていません</span> : <Short at={key.usedAt} />}
            </td>
            <td data-label="操作">
              <div class="button-row">
                <a class="button quiet sm" href={`/admin/admin-keys/${key.id}`}>
                  取り消す…
                </a>
              </div>
            </td>
          </tr>
        ))}
      </DataTable>
    )}
  </section>
);

export const AddAdminKey = ({ error }: { error: string | null }) => (
  <Modal id="add-admin-key" title="管理者の鍵を発行" error={error ?? undefined} open back="/admin">
    <form method="post" action="/admin/admin-keys">
      <label for="key-name">名前</label>
      <input id="key-name" name="name" placeholder="例: macbook" autocomplete="off" required autofocus />
      <p class="warning">
        <b>この鍵を置いた端末は、管理者と同じ操作ができます。</b>
        手元のエージェントからも実行できます。期限はありません。
      </p>
      <div class="modal-actions">
        <a class="button quiet" href="/admin">
          やめる
        </a>
        <button type="submit">発行する</button>
      </div>
    </form>
  </Modal>
);

export const RemoveAdminKey = ({ adminKey }: { adminKey: AdminKey }) => (
  <Modal id="remove-admin-key" title={`管理者の鍵 ${adminKey.name} を取り消しますか`} open back="/admin">
    <p>この鍵では管理できなくなります。この鍵で追加した端末と招待、許可した外部通信は残ります。</p>
    <form class="modal-actions" method="post" action={`/admin/admin-keys/${adminKey.id}/delete`}>
      <a class="button quiet" href="/admin">
        やめる
      </a>
      <button class="danger" type="submit">
        取り消す
      </button>
    </form>
  </Modal>
);

/** 作った鍵は、今だけ見せる */
export const AdminKeyPage = ({ shell, adminKey }: { shell: Shell; adminKey: string }) => (
  <Page shell={shell} here={{ section: 'machines' }} title="管理者の鍵を発行しました" script="ui">
    <section>
      <h2>1. 鍵をコピーする</h2>
      <p class="bad">この鍵は今しか表示されません。</p>
      <pre class="secret" data-copy>
        {adminKey}
      </pre>
    </section>
    <section>
      <h2>2. 使う端末に保存する</h2>
      <p>ログイン済みの端末で実行します。</p>
      <PasteCommand command="sympathy admin key" />
    </section>
    <p>
      <a href="/admin">端末の一覧へ</a>
    </p>
  </Page>
);

export const KeyPage = ({
  shell,
  name,
  machineKey,
  origin,
  rekeyed,
}: {
  shell: Shell;
  name: string;
  machineKey: string;
  origin: string;
  /** 再発行（追加ではない） */
  rekeyed?: boolean;
}) => (
  <Page
    shell={shell}
    here={{ section: 'machines' }}
    title={`端末 ${name} ${rekeyed ? 'のキーを再発行しました' : 'を追加しました'}`}
    script="ui"
  >
    <section>
      <h2>1. キーをコピーする</h2>
      <p class="bad">このキーは今しか表示されません。</p>
      <pre class="secret" data-copy>
        {machineKey}
      </pre>
    </section>
    <section>
      <h2>2. {name} にする端末でログインする</h2>
      <PasteCommand command={`sympathy login ${origin}`} />
    </section>
    {rekeyed ? (
      <p>前のキーは無効です。ログインすると再接続します。</p>
    ) : (
      <section>
        <h2>3. プロジェクトを登録して起動する</h2>
        <pre data-copy>{'sympathy add <フォルダ> --agent claude\nsympathy daemon'}</pre>
      </section>
    )}
    <p>
      <a href="/admin">端末の一覧へ</a>
    </p>
  </Page>
);
