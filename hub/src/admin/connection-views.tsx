// 外部 API の接続先（F22・管理者）。メンバーの画面と同じ作り：表・右上の追加・行を押して開くモーダル
import type { Workspace } from '../chat.ts';
import { type Connection, METHODS } from '../connections.ts';
import { Icon } from './icons.tsx';
import { Modal, Page, type Shell } from './layout.tsx';

const Warning = () => (
  <p class="warning">
    <b>選んだワークスペースの全員が使えます。</b>料金のかかる API や書き込みの操作は、必要なものだけにしてください。
  </p>
);

const Fields = ({
  connection,
  workspaces,
}: {
  connection: Connection | undefined;
  workspaces: readonly Workspace[];
}) => (
  <>
    <label for="connection-base">URL</label>
    <input
      id="connection-base"
      name="base"
      type="url"
      value={connection?.base ?? ''}
      placeholder="https://api.example.com/v1/"
      required
    />
    <fieldset class="picks">
      <legend>許可する操作</legend>
      <div class="chips">
        {METHODS.map((method) => (
          <label class="check">
            <input
              type="checkbox"
              name="method"
              value={method}
              checked={connection === undefined ? method === 'GET' : connection.methods.includes(method)}
            />
            <span>{method}</span>
          </label>
        ))}
      </div>
    </fieldset>
    <label for="connection-header">認証ヘッダー名（任意）</label>
    <input
      id="connection-header"
      name="header"
      value={connection?.header ?? ''}
      placeholder="例: Authorization"
      autocomplete="off"
    />
    <label for="connection-secret">認証ヘッダーの値</label>
    <input
      id="connection-secret"
      name="secret"
      type="password"
      autocomplete="off"
      placeholder={connection?.header ? '登録済み（変えるときだけ入力）' : '例: Bearer xxxx'}
    />
    <label for="connection-rate">1 分の呼び出し上限</label>
    <input
      id="connection-rate"
      name="perMinute"
      type="number"
      min="1"
      max="600"
      value={connection?.perMinute ?? 60}
      required
    />
    <fieldset class="picks">
      <legend>使えるワークスペース</legend>
      <div class="choices">
        {workspaces.map((w) => (
          <label class="check">
            <input
              type="checkbox"
              name="workspace"
              value={w.id}
              checked={connection?.workspaces.includes(w.id) ?? false}
            />
            <span>{w.name}</span>
          </label>
        ))}
      </div>
    </fieldset>
    <Warning />
  </>
);

export const ConnectionsPage = ({
  shell,
  connections,
  workspaces,
  selected,
  error,
}: {
  shell: Shell;
  connections: readonly Connection[];
  workspaces: readonly Workspace[];
  selected?: Connection | undefined;
  /** 追加に失敗した理由 */
  error?: string | undefined;
}) => {
  const names = new Map(workspaces.map((w) => [w.id, w.name]));
  return (
    <Page shell={shell} here={{ section: 'connections' }} title="接続先" script="ui">
      <section>
        <div class="section-head">
          <h2>外部 API の接続先</h2>
          <button type="button" class="sm" popovertarget="add-connection">
            <Icon name="plus" />
            追加
          </button>
        </div>
        {connections.length === 0 ? (
          <p>まだありません。アーティファクトのアプリから呼ぶ外部 API を登録します。</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>名前</th>
                <th>URL</th>
                <th>操作</th>
                <th>使えるワークスペース</th>
              </tr>
            </thead>
            <tbody>
              {connections.map((c) => {
                const href = `/admin/connections?name=${encodeURIComponent(c.name)}`;
                return (
                  <tr data-href={href}>
                    <td data-label="名前">
                      <a href={href} title={`${c.name} の設定`}>
                        {c.name}
                      </a>
                    </td>
                    <td data-label="URL">{c.base}</td>
                    <td data-label="操作">{c.methods.join('・')}</td>
                    <td data-label="参加先">
                      {c.workspaces.length === 0 ? (
                        <span class="muted">なし</span>
                      ) : (
                        <span class="chips">
                          {c.workspaces.map((id) => (
                            <span class="badge off">{names.get(id) ?? '削除済み'}</span>
                          ))}
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>
      <Modal id="add-connection" title="接続先を追加" error={error} back="/admin/connections">
        <form method="post" action="/admin/connections">
          <label for="connection-name">名前（アプリで指定する）</label>
          <input
            id="connection-name"
            name="name"
            placeholder="例: weather"
            pattern="[a-z0-9][a-z0-9_\-]{0,31}"
            autocapitalize="none"
            autocomplete="off"
            required
          />
          <Fields connection={undefined} workspaces={workspaces} />
          <div class="modal-actions">
            <button type="button" class="quiet" popovertarget="add-connection" popovertargetaction="hide">
              やめる
            </button>
            <button type="submit">追加</button>
          </div>
        </form>
      </Modal>
      {selected !== undefined && (
        <Modal id="connection" title={selected.name} open back="/admin/connections">
          <form method="post" action="/admin/connections">
            <input type="hidden" name="name" value={selected.name} />
            <Fields connection={selected} workspaces={workspaces} />
            <div class="modal-actions">
              <button type="button" class="quiet remove" popovertarget="remove-connection">
                削除…
              </button>
              <a class="button quiet" href="/admin/connections">
                閉じる
              </a>
              <button type="submit">保存</button>
            </div>
          </form>
          <Modal id="remove-connection" title={`接続先 ${selected.name} を削除しますか`}>
            <p>この接続先を使うアプリは、呼び出せなくなります。</p>
            <form class="modal-actions" method="post" action="/admin/connections/delete">
              <input type="hidden" name="name" value={selected.name} />
              <button type="button" class="quiet" popovertarget="remove-connection" popovertargetaction="hide">
                やめる
              </button>
              <button type="submit" class="danger">
                削除する
              </button>
            </form>
          </Modal>
        </Modal>
      )}
    </Page>
  );
};
